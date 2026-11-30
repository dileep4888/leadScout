import type {
  LeadMessageTone,
  LeadScoutLead,
  LeadScoutService,
  LeadScoutStreamEvent,
  ParsedLeadQuery,
} from '../types/leadscout';

async function leadScoutFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof data?.error === 'string'
        ? data.error
        : `LeadScout request failed with status ${res.status}`
    );
  }
  return data as T;
}

export async function parseLeadScoutQuery(
  query: string,
  service: LeadScoutService
): Promise<ParsedLeadQuery> {
  const data = await leadScoutFetch<{ parsed: ParsedLeadQuery }>('/api/leadscout/parse', {
    method: 'POST',
    body: JSON.stringify({ query, service }),
  });
  return data.parsed;
}

export interface FindLeadsResponse {
  parsed: ParsedLeadQuery;
  leads: LeadScoutLead[];
  totalFound: number;
  cached: boolean;
  isDemo: boolean;
  creditsUsed: number;
}

export async function findLeadScoutLeads(
  query: string,
  service: LeadScoutService,
  maxLeads?: number
): Promise<FindLeadsResponse> {
  return leadScoutFetch<FindLeadsResponse>('/api/leadscout/find', {
    method: 'POST',
    body: JSON.stringify({
      query,
      service,
      ...(typeof maxLeads === 'number' ? { maxLeads } : {}),
    }),
  });
}

export interface AnalyzeWebsitesResponse {
  leads: LeadScoutLead[];
  analyzedCount: number;
  creditsUsed: number;
}

export async function analyzeLeadScoutWebsites(
  leads: LeadScoutLead[],
  topN?: number
): Promise<AnalyzeWebsitesResponse> {
  return leadScoutFetch<AnalyzeWebsitesResponse>('/api/leadscout/analyze', {
    method: 'POST',
    body: JSON.stringify({ leads, ...(typeof topN === 'number' ? { topN } : {}) }),
  });
}

export interface ScoringRuleEntry {
  ruleId: string;
  label: string;
  maxPoints: number;
  condition: string;
}

export interface ScoringRulesTable {
  website_seo: ScoringRuleEntry[];
  social_video: ScoringRuleEntry[];
}

export interface ScoreLeadsResponse {
  leads: LeadScoutLead[];
  service: LeadScoutService;
  explanationSource: 'gemini' | 'template';
  rules: ScoringRulesTable;
}

export async function scoreLeadScoutLeads(
  leads: LeadScoutLead[],
  service: LeadScoutService
): Promise<ScoreLeadsResponse> {
  return leadScoutFetch<ScoreLeadsResponse>('/api/leadscout/score', {
    method: 'POST',
    body: JSON.stringify({ leads, service }),
  });
}

export async function fetchLeadScoutScoringRules(): Promise<{ rules: ScoringRulesTable }> {
  return leadScoutFetch<{ rules: ScoringRulesTable }>('/api/leadscout/scoring-rules', {
    method: 'GET',
  });
}

export interface GenerateMessagesResponse {
  leads: LeadScoutLead[];
  service: LeadScoutService;
  messageSource: 'gemini' | 'template';
}

export async function generateLeadScoutMessages(
  leads: LeadScoutLead[],
  service: LeadScoutService,
  tones?: LeadMessageTone[]
): Promise<GenerateMessagesResponse> {
  return leadScoutFetch<GenerateMessagesResponse>('/api/leadscout/messages', {
    method: 'POST',
    body: JSON.stringify({ leads, service, ...(tones ? { tones } : {}) }),
  });
}

export interface LeadScoutSearchSnapshot {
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

export async function startLeadScoutSearch(
  query: string,
  service: LeadScoutService,
  maxLeads?: number
): Promise<{ searchId: string }> {
  return leadScoutFetch<{ searchId: string }>('/api/leadscout/search', {
    method: 'POST',
    body: JSON.stringify({
      query,
      service,
      ...(typeof maxLeads === 'number' ? { maxLeads } : {}),
    }),
  });
}

export async function getLeadScoutSearchStatus(
  searchId: string
): Promise<LeadScoutSearchSnapshot> {
  return leadScoutFetch<LeadScoutSearchSnapshot>(
    `/api/leadscout/search/${encodeURIComponent(searchId)}`,
    { method: 'GET' }
  );
}
