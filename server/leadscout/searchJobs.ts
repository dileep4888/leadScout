import crypto from 'node:crypto';
import { findLeads } from './findLeads.ts';
import { generateMessagesBatch } from './message.ts';
import { parseQuery } from './parseQuery.ts';
import { buildFallbackExplanation, generateExplanations, scoreLead } from './score.ts';
import type {
  ParsedQuery,
  RawMapLead,
  ScoredLead,
  SearchJobSnapshot,
  SearchStreamEvent,
  SenderProfile,
  ServiceKey,
  WebsiteCheck,
} from './types.ts';
import { analyzeWebsiteWithCredits, selectLeadIdsForAnalysis } from './websiteAnalyzer.ts';

interface InternalSearchJob {
  id: string;
  createdAt: number;
  status: 'running' | 'done' | 'error';
  parsed?: ParsedQuery;
  leads: ScoredLead[];
  events: SearchStreamEvent[];
  creditsUsed: number;
  demo: boolean;
  error?: string;
  listeners: Set<(event: SearchStreamEvent) => void>;
}

const JOB_TTL_MS = 60 * 60 * 1000;
const jobs = new Map<string, InternalSearchJob>();

function pruneExpiredJobs(): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs.entries()) {
    if (job.createdAt < cutoff) {
      job.listeners.clear();
      jobs.delete(id);
    }
  }
}

function emitEvent(job: InternalSearchJob, event: SearchStreamEvent): void {
  job.events.push(event);
  for (const listener of job.listeners) {
    try {
      listener(event);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function emptyUncheckedWebsite(reason: string): WebsiteCheck {
  return {
    checked: false,
    reachable: false,
    https: false,
    mobileFriendly: false,
    hasContactForm: false,
    hasBooking: false,
    socialLinks: {},
    error: reason,
  };
}

export function createSearchJob(params: {
  query: string;
  service?: ServiceKey;
  senderProfile?: Partial<SenderProfile>;
}): string {
  pruneExpiredJobs();
  const id = `ls_${crypto.randomBytes(6).toString('hex')}`;
  const job: InternalSearchJob = {
    id,
    createdAt: Date.now(),
    status: 'running',
    leads: [],
    events: [],
    creditsUsed: 0,
    demo: false,
    listeners: new Set(),
  };
  jobs.set(id, job);

  void runSearchPipeline(job, params.query, params.service, params.senderProfile);
  return id;
}

async function runSearchPipeline(
  job: InternalSearchJob,
  rawQuery: string,
  service?: ServiceKey,
  senderProfile?: Partial<SenderProfile>
): Promise<void> {
  try {
    // 1. Parse Hinglish / English query
    const parsed = await parseQuery(rawQuery, service);
    job.parsed = parsed;
    emitEvent(job, { type: 'parsed', parsed });

    // 2. Discover Google Maps leads (or demo leads if DEMO_MODE / unconfigured)
    const mapsRes = await findLeads(parsed);
    job.demo = mapsRes.demo;
    job.creditsUsed += mapsRes.creditsUsed;

    if (mapsRes.error && mapsRes.leads.length === 0) {
      job.status = 'error';
      job.error = mapsRes.error;
      emitEvent(job, {
        type: 'error',
        message: mapsRes.error,
        recoverable: false,
      });
      return;
    }

    emitEvent(job, {
      type: 'maps_done',
      count: mapsRes.leads.length,
      cached: mapsRes.cached,
      demo: mapsRes.demo,
    });

    if (mapsRes.leads.length === 0) {
      job.status = 'done';
      job.leads = [];
      emitEvent(job, { type: 'scoring_done' });
      emitEvent(job, { type: 'messages_done', leads: [] });
      emitEvent(job, { type: 'done', creditsUsed: job.creditsUsed, demo: job.demo });
      return;
    }

    // 3. Analyze top ANALYZE_TOP_N leads (concurrency 3) & emit live updates
    const selectedIds = selectLeadIdsForAnalysis(mapsRes.leads);
    const toAnalyze = mapsRes.leads.filter((l) => selectedIds.has(l.id));
    const remaining = mapsRes.leads.filter((l) => !selectedIds.has(l.id));

    const scoredById = new Map<string, ScoredLead>();
    let startedCount = 0;
    let cursor = 0;
    const totalToAnalyze = toAnalyze.length;
    const concurrency = Math.min(5, Math.max(1, totalToAnalyze));

    async function worker(): Promise<void> {
      while (true) {
        const idx = cursor++;
        if (idx >= toAnalyze.length) return;
        const rawLead: RawMapLead = toAnalyze[idx];
        const currentStep = ++startedCount;

        emitEvent(job, {
          type: 'analyzing',
          index: currentStep,
          total: totalToAnalyze,
          name: rawLead.name,
        });

        try {
          const { check, creditsUsed } = await analyzeWebsiteWithCredits(
            rawLead.website,
            rawLead.presetCheck
          );
          job.creditsUsed += creditsUsed;

          const base = scoreLead(rawLead, check, parsed.service);
          const provisional: ScoredLead = {
            ...base,
            explanation: buildFallbackExplanation(
              { ...base, explanation: '' },
              parsed.service
            ),
          };
          scoredById.set(provisional.id, provisional);
          emitEvent(job, { type: 'analyzed', lead: provisional });
        } catch (err) {
          const fallbackCheck = emptyUncheckedWebsite(
            err instanceof Error ? err.message : 'Website check failed'
          );
          const base = scoreLead(rawLead, fallbackCheck, parsed.service);
          const provisional: ScoredLead = {
            ...base,
            confidence: 'low',
            explanation: buildFallbackExplanation(
              { ...base, confidence: 'low', explanation: '' },
              parsed.service
            ),
          };
          scoredById.set(provisional.id, provisional);
          emitEvent(job, { type: 'analyzed', lead: provisional });
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    // Score remaining leads deterministically without spending scrape credits
    for (const rawLead of remaining) {
      const check = rawLead.presetCheck
        ? rawLead.presetCheck
        : emptyUncheckedWebsite('Not audited (outside top website audit limit)');
      const base = scoreLead(rawLead, check, parsed.service);
      const provisional: ScoredLead = {
        ...base,
        explanation: buildFallbackExplanation(
          { ...base, explanation: '' },
          parsed.service
        ),
      };
      scoredById.set(provisional.id, provisional);
    }

    const combinedLeads = mapsRes.leads
      .map((l) => scoredById.get(l.id))
      .filter((x): x is ScoredLead => Boolean(x))
      .sort((a, b) => b.score - a.score);

    job.leads = combinedLeads;

    // 4 & 5 in parallel: Batched Gemini explanations + WhatsApp pitches
    const [withExplanations, withMessagesOnly] = await Promise.all([
      generateExplanations(combinedLeads, parsed.service),
      generateMessagesBatch(combinedLeads, parsed.service, 'friendly', senderProfile),
    ]);
    const msgById = new Map(withMessagesOnly.map((l) => [l.id, l.message]));
    const withMessages = withExplanations.map((l) => ({
      ...l,
      message: msgById.get(l.id) || l.message,
    }));
    job.leads = withMessages;
    emitEvent(job, { type: 'scoring_done' });
    emitEvent(job, { type: 'messages_done', leads: withMessages });

    // 6. Done
    job.status = 'done';
    emitEvent(job, {
      type: 'done',
      creditsUsed: job.creditsUsed,
      demo: job.demo,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lead search failed unexpectedly.';
    job.status = 'error';
    job.error = msg;
    emitEvent(job, {
      type: 'error',
      message: msg,
      recoverable: true,
    });
  }
}

export function getSearchJobSnapshot(id: string): SearchJobSnapshot | null {
  pruneExpiredJobs();
  const job = jobs.get(id);
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    parsed: job.parsed,
    leads: job.leads,
    events: job.events,
    creditsUsed: job.creditsUsed,
    demo: job.demo,
    ...(job.error ? { error: job.error } : {}),
  };
}

export function subscribeToSearchJob(
  id: string,
  listener: (event: SearchStreamEvent) => void
): { snapshot: SearchJobSnapshot; unsubscribe: () => void } | null {
  const job = jobs.get(id);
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
      demo: job.demo,
      ...(job.error ? { error: job.error } : {}),
    },
    unsubscribe: () => {
      job.listeners.delete(listener);
    },
  };
}

export function findLeadInJobs(leadId: string): ScoredLead | null {
  for (const job of jobs.values()) {
    const found = job.leads.find((l) => l.id === leadId);
    if (found) return found;
  }
  return null;
}
