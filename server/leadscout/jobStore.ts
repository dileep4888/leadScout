import crypto from 'node:crypto';
import type {
  LeadScoutLead,
  LeadScoutService,
  LeadScoutStreamEvent,
  ParsedLeadQuery,
} from '../../src/types/leadscout.ts';
import { getCachedResult, setCachedResult } from '../providers/types.ts';
import { analyzeLeadScoutWebsites } from './analyzeWebsites.ts';
import { findLeads, getMaxLeadsConfig, isDemoModeEnabled } from './findLeads.ts';
import { generateOutreachMessagesBatch } from './messageWriter.ts';
import { normalizeService, parseQuery } from './parseQuery.ts';
import { buildTemplateExplanation, scoreAndExplainLeads, scoreSingleLead } from './scoreLeads.ts';

const JOB_TTL_MS = 60 * 60 * 1000;
const PIPELINE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface LeadScoutJobSnapshot {
  id: string;
  status: 'running' | 'done' | 'error';
  parsed?: ParsedLeadQuery;
  leads: LeadScoutLead[];
  events: LeadScoutStreamEvent[];
  creditsUsed: number;
  cached: boolean;
  isDemo: boolean;
  explanationSource?: 'gemini' | 'template';
  messageSource?: 'gemini' | 'template';
  error?: string;
}

interface InternalJob extends LeadScoutJobSnapshot {
  createdAt: number;
  listeners: Set<(event: LeadScoutStreamEvent) => void>;
}

const jobStore = new Map<string, InternalJob>();

function pruneExpiredJobs(): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobStore.entries()) {
    if (job.createdAt < cutoff) {
      job.listeners.clear();
      jobStore.delete(id);
    }
  }
}

function emitJobEvent(job: InternalJob, event: LeadScoutStreamEvent): void {
  job.events.push(event);
  for (const listener of job.listeners) {
    try {
      listener(event);
    } catch {
      // Ignore closed subscriber errors
    }
  }
}

function buildPipelineCacheKey(parsed: ParsedLeadQuery, maxLeads: number): string {
  return [
    'leadscout:pipeline:v1',
    isDemoModeEnabled() ? 'demo' : 'live',
    parsed.city.toLowerCase(),
    (parsed.locality || '').toLowerCase(),
    parsed.category.toLowerCase(),
    parsed.service.toLowerCase(),
    parsed.intent,
    parsed.minRating ?? '',
    parsed.maxReviews ?? '',
    maxLeads,
  ].join(':');
}

async function runLeadScoutJob(
  job: InternalJob,
  rawQuery: string,
  service: LeadScoutService,
  maxLeads?: number
): Promise<void> {
  try {
    const resolvedMaxLeads = getMaxLeadsConfig(maxLeads);
    // Step 1: Parse Hinglish / English query
    const parsed = await parseQuery(rawQuery, service);
    job.parsed = parsed;
    emitJobEvent(job, { type: 'parsed', parsed });

    // Check 24h full pipeline cache (zero Scrapingdog credits + instant replay)
    const pipelineKey = buildPipelineCacheKey(parsed, resolvedMaxLeads);
    const cachedPipeline = getCachedResult<{
      leads: LeadScoutLead[];
      isDemo: boolean;
      explanationSource: 'gemini' | 'template';
      messageSource: 'gemini' | 'template';
    }>(pipelineKey);

    if (cachedPipeline) {
      job.cached = true;
      job.isDemo = cachedPipeline.isDemo;
      job.creditsUsed = 0;
      job.explanationSource = cachedPipeline.explanationSource;
      job.messageSource = cachedPipeline.messageSource;
      job.leads = cachedPipeline.leads;

      emitJobEvent(job, {
        type: 'maps_done',
        totalFound: cachedPipeline.leads.length,
        isDemo: cachedPipeline.isDemo,
        cached: true,
      });

      job.status = 'done';
      emitJobEvent(job, {
        type: 'done',
        creditsUsed: 0,
        cached: true,
        isDemo: cachedPipeline.isDemo,
        leads: cachedPipeline.leads,
      });
      return;
    }

    // Step 2: Discover Google Maps leads (or demo leads)
    const found = await findLeads(parsed, { maxLeads: resolvedMaxLeads });
    job.isDemo = found.isDemo;
    job.creditsUsed += found.creditsUsed;

    if (found.error && found.leads.length === 0) {
      job.status = 'error';
      job.error = found.error;
      emitJobEvent(job, { type: 'error', message: found.error });
      return;
    }

    emitJobEvent(job, {
      type: 'maps_done',
      totalFound: found.leads.length,
      isDemo: found.isDemo,
      cached: found.cached,
    });

    if (found.leads.length === 0) {
      job.status = 'done';
      job.leads = [];
      emitJobEvent(job, {
        type: 'done',
        creditsUsed: job.creditsUsed,
        cached: found.cached,
        leads: [],
      });
      return;
    }

    // Step 3: Analyze top ANALYZE_TOP_N websites (concurrency 3, URL cache)
    const analyzedResult = await analyzeLeadScoutWebsites(found.leads, {
      onStart: ({ index, total, name }) => {
        emitJobEvent(job, { type: 'analyzing', index, total, name });
      },
      onProgress: ({ index, total, lead, creditsUsed }) => {
        job.creditsUsed += creditsUsed;
        const provisionallyScored = scoreSingleLead(lead, parsed.service);
        const provisional: LeadScoutLead = {
          ...provisionallyScored,
          explanation: buildTemplateExplanation(provisionallyScored, parsed.service),
        };
        emitJobEvent(job, {
          type: 'analyzed',
          index,
          total,
          lead: provisional,
          creditsUsed: job.creditsUsed,
        });
      },
    });

    // Step 4 & 5 in parallel: Score/explain leads AND draft Hinglish/English outreach messages simultaneously
    const preScoredLeads = analyzedResult.leads.map((lead) => scoreSingleLead(lead, parsed.service));
    const [scoredResult, messagedResult] = await Promise.all([
      scoreAndExplainLeads(preScoredLeads, parsed.service),
      generateOutreachMessagesBatch(preScoredLeads, parsed.service),
    ]);
    job.explanationSource = scoredResult.explanationSource;
    job.messageSource = messagedResult.messageSource;

    const messagesById = new Map(messagedResult.leads.map((l) => [l.id, l.messages]));
    const mergedLeads = scoredResult.leads.map((l) => ({
      ...l,
      messages: messagesById.get(l.id) || l.messages,
    }));
    job.leads = mergedLeads;

    if (mergedLeads.length > 0) {
      setCachedResult(
        pipelineKey,
        {
          leads: mergedLeads,
          isDemo: found.isDemo,
          explanationSource: scoredResult.explanationSource,
          messageSource: messagedResult.messageSource,
        },
        PIPELINE_CACHE_TTL_MS
      );
    }

    // Step 6: Done
    job.status = 'done';
    emitJobEvent(job, {
      type: 'done',
      creditsUsed: job.creditsUsed,
      cached: found.cached,
      isDemo: found.isDemo,
      leads: mergedLeads,
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : 'LeadScout search failed unexpectedly.';
    const message = rawMsg
      .replace(/(api_key|key)=[^&\s]+/gi, '$1=[REDACTED]')
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
      .replace(/AQ\.[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]');
    job.status = 'error';
    job.error = message;
    emitJobEvent(job, { type: 'error', message });
  }
}

export function createLeadScoutSearchJob(
  query: string,
  rawService?: string,
  maxLeads?: number
): string {
  pruneExpiredJobs();
  const service = normalizeService(rawService);
  const id = `ls_${crypto.randomBytes(6).toString('hex')}`;
  const job: InternalJob = {
    id,
    createdAt: Date.now(),
    status: 'running',
    leads: [],
    events: [],
    creditsUsed: 0,
    cached: false,
    isDemo: false,
    listeners: new Set(),
  };
  jobStore.set(id, job);
  void runLeadScoutJob(job, query, service, maxLeads);
  return id;
}

export function getLeadScoutJobSnapshot(id: string): LeadScoutJobSnapshot | null {
  pruneExpiredJobs();
  const job = jobStore.get(id);
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    parsed: job.parsed,
    leads: job.leads,
    events: [...job.events],
    creditsUsed: job.creditsUsed,
    cached: job.cached,
    isDemo: job.isDemo,
    explanationSource: job.explanationSource,
    messageSource: job.messageSource,
    ...(job.error ? { error: job.error } : {}),
  };
}

export function subscribeToLeadScoutJob(
  id: string,
  listener: (event: LeadScoutStreamEvent) => void
): { snapshot: LeadScoutJobSnapshot; unsubscribe: () => void } | null {
  pruneExpiredJobs();
  const job = jobStore.get(id);
  if (!job) return null;

  job.listeners.add(listener);
  return {
    snapshot: {
      id: job.id,
      status: job.status,
      parsed: job.parsed,
      leads: job.leads,
      events: [...job.events],
      creditsUsed: job.creditsUsed,
      cached: job.cached,
      isDemo: job.isDemo,
      explanationSource: job.explanationSource,
      messageSource: job.messageSource,
      ...(job.error ? { error: job.error } : {}),
    },
    unsubscribe: () => {
      job.listeners.delete(listener);
    },
  };
}
