import type { Express, Request, Response } from 'express';
import type {
  LeadMessageTone,
  LeadScoutLead,
  LeadScoutStreamEvent,
} from '../../src/types/leadscout.ts';
import { createRateLimiter } from '../auth.ts';
import { getAllProviderHealth } from '../providers/types.ts';
import { analyzeLeadScoutWebsites } from './analyzeWebsites.ts';
import { findLeads, isDemoModeEnabled } from './findLeads.ts';
import {
  createLeadScoutSearchJob,
  getLeadScoutJobSnapshot,
  subscribeToLeadScoutJob,
} from './jobStore.ts';
import { generateOutreachMessagesBatch } from './messageWriter.ts';
import { normalizeService, parseQuery, parseQueryWithMeta } from './parseQuery.ts';
import { LEADSCOUT_SCORING_RULES, scoreAndExplainLeads } from './scoreLeads.ts';

const leadScoutLimiter = createRateLimiter('leadscout', 30, 60 * 1000);
const leadScoutStreamLimiter = createRateLimiter('leadscout_stream', 60, 60 * 1000);
const leadScoutPollLimiter = createRateLimiter('leadscout_poll', 120, 60 * 1000);

const VALID_TONES: LeadMessageTone[] = ['short', 'friendly', 'formal'];

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function sanitizeErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  return raw
    .replace(/(api_key|key)=[^&\s]+/gi, '$1=[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]')
    .slice(0, 260);
}

function parseValidatedQueryBody(body: unknown):
  | { ok: true; query: string; service?: string; maxLeads?: number }
  | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  if (typeof body.query !== 'string') {
    return { ok: false, error: 'Search query must be a string.' };
  }
  const query = body.query.trim();
  if (query.length < 2) {
    return { ok: false, error: 'Search query must be at least 2 characters.' };
  }
  if (query.length > 300) {
    return { ok: false, error: 'Search query must be 300 characters or fewer.' };
  }
  if (body.service !== undefined && typeof body.service !== 'string') {
    return { ok: false, error: 'Service must be a string when provided.' };
  }
  let maxLeads: number | undefined;
  if (body.maxLeads !== undefined) {
    const num = Number(body.maxLeads);
    if (!Number.isFinite(num) || num < 1 || num > 100) {
      return { ok: false, error: 'maxLeads must be a number between 1 and 100.' };
    }
    maxLeads = Math.floor(num);
  }
  return {
    ok: true,
    query,
    service: typeof body.service === 'string' ? body.service.slice(0, 60) : undefined,
    ...(maxLeads !== undefined ? { maxLeads } : {}),
  };
}

function parseValidatedLeadsBody(body: unknown):
  | { ok: true; leads: LeadScoutLead[]; obj: Record<string, unknown> }
  | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const rawLeads = body.leads;
  if (!Array.isArray(rawLeads) || rawLeads.length === 0) {
    return { ok: false, error: 'A non-empty leads array is required.' };
  }
  if (rawLeads.length > 100) {
    return { ok: false, error: 'Maximum 100 leads allowed per request.' };
  }
  const invalid = rawLeads.some(
    (item) =>
      !isPlainObject(item) ||
      typeof item.id !== 'string' ||
      !item.id.trim() ||
      typeof item.name !== 'string' ||
      !item.name.trim()
  );
  if (invalid) {
    return {
      ok: false,
      error: 'Every lead item must include valid non-empty string "id" and "name" fields.',
    };
  }
  return {
    ok: true,
    leads: rawLeads as LeadScoutLead[],
    obj: body,
  };
}

export function registerLeadScoutRoutes(app: Express): void {
  app.get('/api/leadscout/status', leadScoutLimiter, (_req: Request, res: Response) => {
    const health = getAllProviderHealth();
    const sanitize = (p?: (typeof health)[number]) =>
      p
        ? {
            id: p.id,
            configured: p.configured,
            enabled: p.enabled,
            requestsMade: p.requestsMade,
            successfulRequests: p.successfulRequests,
            failedRequests: p.failedRequests,
            lastSuccessfulSync: p.lastSuccessfulSync,
            lastError: p.lastError ? sanitizeErrorMessage(new Error(p.lastError), p.lastError) : null,
          }
        : null;
    res.json({
      demoMode: isDemoModeEnabled(),
      providers: {
        gemini: sanitize(health.find((p) => p.id === 'gemini')),
        google_maps_search: sanitize(health.find((p) => p.id === 'google_maps_search')),
        google_maps_places: sanitize(health.find((p) => p.id === 'google_maps_places')),
        scrapingdog: sanitize(health.find((p) => p.id === 'scrapingdog')),
      },
    });
  });

  app.post('/api/leadscout/parse', leadScoutLimiter, async (req: Request, res: Response) => {
    try {
      const check = parseValidatedQueryBody(req.body);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      const service = normalizeService(check.service);
      const { parsed, geminiError } = await parseQueryWithMeta(check.query, service);
      res.json({ parsed, ...(geminiError ? { geminiError } : {}) });
    } catch (err) {
      res.status(500).json({
        error: sanitizeErrorMessage(err, 'Failed to parse LeadScout query.'),
      });
    }
  });

  app.post('/api/leadscout/find', leadScoutLimiter, async (req: Request, res: Response) => {
    try {
      const check = parseValidatedQueryBody(req.body);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      const service = normalizeService(check.service);
      const parsed = await parseQuery(check.query, service);
      const result = await findLeads(parsed, { maxLeads: check.maxLeads });
      if (result.error && result.leads.length === 0) {
        res.status(502).json({
          error: sanitizeErrorMessage(new Error(result.error), 'Lead discovery provider failed.'),
          parsed,
          leads: [],
          cached: result.cached,
          isDemo: result.isDemo,
          creditsUsed: result.creditsUsed,
        });
        return;
      }
      res.json({
        parsed,
        leads: result.leads,
        totalFound: result.totalFound,
        cached: result.cached,
        isDemo: result.isDemo,
        creditsUsed: result.creditsUsed,
      });
    } catch (err) {
      res.status(500).json({
        error: sanitizeErrorMessage(err, 'Lead discovery failed.'),
      });
    }
  });

  app.post('/api/leadscout/analyze', leadScoutLimiter, async (req: Request, res: Response) => {
    try {
      const check = parseValidatedLeadsBody(req.body);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      let topN: number | undefined;
      if (check.obj.topN !== undefined) {
        if (
          typeof check.obj.topN !== 'number' ||
          !Number.isFinite(check.obj.topN) ||
          check.obj.topN < 1 ||
          check.obj.topN > 25
        ) {
          res.status(400).json({ error: 'topN must be a number between 1 and 25.' });
          return;
        }
        topN = Math.floor(check.obj.topN);
      }

      const result = await analyzeLeadScoutWebsites(check.leads, { topN });
      res.json({
        leads: result.leads,
        analyzedCount: result.analyzedCount,
        creditsUsed: result.creditsUsed,
      });
    } catch (err) {
      res.status(500).json({
        error: sanitizeErrorMessage(err, 'Website analysis failed.'),
      });
    }
  });

  app.post('/api/leadscout/score', leadScoutLimiter, async (req: Request, res: Response) => {
    try {
      const check = parseValidatedLeadsBody(req.body);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      if (check.obj.service !== undefined && typeof check.obj.service !== 'string') {
        res.status(400).json({ error: 'Service must be a string when provided.' });
        return;
      }
      const service = normalizeService(
        typeof check.obj.service === 'string' ? check.obj.service : undefined
      );
      const result = await scoreAndExplainLeads(check.leads, service);
      res.json({
        leads: result.leads,
        service,
        explanationSource: result.explanationSource,
        ...(result.geminiError ? { geminiError: result.geminiError } : {}),
        rules: LEADSCOUT_SCORING_RULES,
      });
    } catch (err) {
      res.status(500).json({
        error: sanitizeErrorMessage(err, 'Scoring failed.'),
      });
    }
  });

  app.get('/api/leadscout/scoring-rules', leadScoutLimiter, (_req: Request, res: Response) => {
    res.json({ rules: LEADSCOUT_SCORING_RULES });
  });

  app.post('/api/leadscout/messages', leadScoutLimiter, async (req: Request, res: Response) => {
    try {
      const check = parseValidatedLeadsBody(req.body);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      if (check.obj.service !== undefined && typeof check.obj.service !== 'string') {
        res.status(400).json({ error: 'Service must be a string when provided.' });
        return;
      }
      let tones: LeadMessageTone[] | undefined;
      if (check.obj.tones !== undefined) {
        if (
          !Array.isArray(check.obj.tones) ||
          check.obj.tones.length === 0 ||
          check.obj.tones.some((t) => !VALID_TONES.includes(t as LeadMessageTone))
        ) {
          res.status(400).json({
            error: 'tones must be a non-empty array containing short, friendly, or formal.',
          });
          return;
        }
        tones = check.obj.tones as LeadMessageTone[];
      }

      const service = normalizeService(
        typeof check.obj.service === 'string' ? check.obj.service : undefined
      );
      const result = await generateOutreachMessagesBatch(check.leads, service, tones);
      res.json({
        leads: result.leads,
        service,
        messageSource: result.messageSource,
        ...(result.geminiError ? { geminiError: result.geminiError } : {}),
      });
    } catch (err) {
      res.status(500).json({
        error: sanitizeErrorMessage(err, 'Message drafting failed.'),
      });
    }
  });

  app.post('/api/leadscout/search', leadScoutLimiter, (req: Request, res: Response) => {
    try {
      const check = parseValidatedQueryBody(req.body);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      const service = normalizeService(check.service);
      const searchId = createLeadScoutSearchJob(check.query, service, check.maxLeads);
      res.json({ searchId });
    } catch (err) {
      res.status(500).json({
        error: sanitizeErrorMessage(err, 'Failed to start LeadScout search.'),
      });
    }
  });

  app.get('/api/leadscout/search/:id/stream', leadScoutStreamLimiter, (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!id || !/^ls_[a-f0-9]{12}$/i.test(id)) {
      res.status(400).json({ error: 'Invalid search ID.' });
      return;
    }

    const existing = getLeadScoutJobSnapshot(id);
    if (!existing) {
      res.status(404).json({ error: 'Search job not found or expired.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let replayedCount = 0;
    let unsubscribeFn = () => {};

    const keepalive = setInterval(() => {
      if (!closed && !res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 15000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(keepalive);
      unsubscribeFn();
    };

    req.on('close', cleanup);

    const pendingLive: LeadScoutStreamEvent[] = [];
    let replayFinished = false;

    const sub = subscribeToLeadScoutJob(id, (event: LeadScoutStreamEvent) => {
      if (closed || res.writableEnded) return;
      if (!replayFinished) {
        pendingLive.push(event);
        return;
      }
      res.write(`data: ${JSON.stringify(event)}\n\n`);
      if (event.type === 'done' || event.type === 'error') {
        cleanup();
        if (!res.writableEnded) res.end();
      }
    });

    if (!sub) {
      cleanup();
      if (!res.writableEnded) res.end();
      return;
    }
    unsubscribeFn = sub.unsubscribe;

    for (const pastEvent of sub.snapshot.events) {
      if (closed || res.writableEnded) break;
      res.write(`data: ${JSON.stringify(pastEvent)}\n\n`);
      replayedCount += 1;
    }
    replayFinished = true;

    for (const evt of pendingLive) {
      if (closed || res.writableEnded) break;
      res.write(`data: ${JSON.stringify(evt)}\n\n`);
      if (evt.type === 'done' || evt.type === 'error') {
        cleanup();
        if (!res.writableEnded) res.end();
        return;
      }
    }

    if (
      replayedCount >= sub.snapshot.events.length &&
      (sub.snapshot.status === 'done' || sub.snapshot.status === 'error')
    ) {
      cleanup();
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.get('/api/leadscout/search/:id', leadScoutPollLimiter, (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!id || !/^ls_[a-f0-9]{12}$/i.test(id)) {
      res.status(400).json({ error: 'Invalid search ID.' });
      return;
    }
    const snapshot = getLeadScoutJobSnapshot(id);
    if (!snapshot) {
      res.status(404).json({ error: 'Search job not found or expired.' });
      return;
    }
    res.json(snapshot);
  });
}
