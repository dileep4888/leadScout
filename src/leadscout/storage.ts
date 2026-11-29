import type {
  LeadScoutHistoryItem,
  LeadScoutLead,
  LeadScoutService,
  LeadTrackerStatus,
  ParsedLeadQuery,
} from '../types/leadscout';

const STATUS_STORAGE_KEY = 'leadscout:lead-statuses:v1';
const HISTORY_STORAGE_KEY = 'leadscout:search-history:v1';
const MAX_HISTORY_ITEMS = 15;

export function getLeadStorageKey(lead: LeadScoutLead): string {
  if (lead.placeId && lead.placeId.trim()) {
    return `place:${lead.placeId.trim()}`;
  }
  const name = lead.name.trim().toLowerCase();
  const detail = (lead.phoneNormalized || lead.address || lead.city || '')
    .trim()
    .toLowerCase();
  return `biz:${name}::${detail}`;
}

export function loadLeadStatuses(): Record<string, LeadTrackerStatus> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STATUS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, LeadTrackerStatus> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v === 'New' || v === 'Contacted' || v === 'Replied') {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveLeadStatus(
  lead: LeadScoutLead,
  status: LeadTrackerStatus
): Record<string, LeadTrackerStatus> {
  const key = getLeadStorageKey(lead);
  const current = loadLeadStatuses();
  const next: Record<string, LeadTrackerStatus> = {
    ...current,
    [key]: status,
  };
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STATUS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota or private-mode errors
    }
  }
  return next;
}

export function getLeadStatus(
  lead: LeadScoutLead,
  statusMap: Record<string, LeadTrackerStatus>
): LeadTrackerStatus {
  const key = getLeadStorageKey(lead);
  return statusMap[key] || statusMap[lead.id] || 'New';
}

export function loadSearchHistory(): LeadScoutHistoryItem[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is LeadScoutHistoryItem => {
      return Boolean(
        item &&
          typeof item === 'object' &&
          typeof (item as LeadScoutHistoryItem).id === 'string' &&
          typeof (item as LeadScoutHistoryItem).query === 'string' &&
          Array.isArray((item as LeadScoutHistoryItem).leads)
      );
    });
  } catch {
    return [];
  }
}

export function saveSearchToHistory(params: {
  query: string;
  service: LeadScoutService;
  parsed: ParsedLeadQuery;
  leads: LeadScoutLead[];
  isDemo: boolean;
}): LeadScoutHistoryItem[] {
  const cleanQuery = params.query.trim();
  if (!cleanQuery) return loadSearchHistory();

  const existing = loadSearchHistory();
  const deduped = existing.filter(
    (item) =>
      !(
        item.query.toLowerCase() === cleanQuery.toLowerCase() &&
        item.service === params.service &&
        item.isDemo === params.isDemo
      )
  );

  const newItem: LeadScoutHistoryItem = {
    id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    query: cleanQuery,
    service: params.service,
    createdAt: new Date().toISOString(),
    leadCount: params.leads.length,
    isDemo: params.isDemo,
    leads: params.leads,
    parsed: params.parsed,
  };

  const next = [newItem, ...deduped].slice(0, MAX_HISTORY_ITEMS);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // If localStorage quota is tight, save a trimmed subset
      try {
        window.localStorage.setItem(
          HISTORY_STORAGE_KEY,
          JSON.stringify(next.slice(0, 5))
        );
      } catch {
        // Ignore storage failure
      }
    }
  }
  return next;
}

export function deleteSearchFromHistory(id: string): LeadScoutHistoryItem[] {
  const next = loadSearchHistory().filter((item) => item.id !== id);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage failure
    }
  }
  return next;
}

export function clearSearchHistory(): LeadScoutHistoryItem[] {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(HISTORY_STORAGE_KEY);
    } catch {
      // Ignore storage failure
    }
  }
  return [];
}
