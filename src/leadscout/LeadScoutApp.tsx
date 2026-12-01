import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Check,
  Clock,
  Download,
  Filter,
  HelpCircle,
  Moon,
  Search,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { MotionConfig, motion } from 'motion/react';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import type {
  LeadMessageTone,
  LeadScoutHistoryItem,
  LeadScoutLead,
  LeadScoutService,
  LeadTrackerStatus,
  ParsedLeadQuery,
} from '../types/leadscout';
import { AgentTimelineView } from './AgentTimelineView';
import { LeadCard } from './LeadCard';
import {
  analyzeLeadScoutWebsites,
  fetchLeadScoutScoringRules,
  generateLeadScoutMessages,
  scoreLeadScoutLeads,
  startLeadScoutSearch,
  type ScoringRulesTable,
} from './api';
import { downloadLeadsCsv } from './csvExport';
import {
  clearSearchHistory,
  deleteSearchFromHistory,
  getLeadStatus,
  loadLeadStatuses,
  loadSearchHistory,
  saveLeadStatus,
  saveSearchToHistory,
} from './storage';
import './leadscout.css';

const SERVICES: LeadScoutService[] = [
  'Website',
  'SEO',
  'Video editing',
  'Social media',
];

const LEAD_COUNT_OPTIONS = [10, 20, 50, 100] as const;

const EXAMPLE_CHIPS: Array<{ query: string; service: LeadScoutService }> = [
  { query: 'Jaipur ke gyms jinki website kharab hai', service: 'Website' },
  { query: 'Malviya Nagar Jaipur mein dentists without website', service: 'Website' },
  { query: 'Indore ke cafes jinka instagram inactive hai', service: 'Social media' },
  { query: 'Pune mein salons with rating 4+ aur kam reviews', service: 'SEO' },
];

type LeadFilterKey =
  | 'score70'
  | 'noWebsite'
  | 'rating4Plus'
  | 'fewReviews'
  | 'hasWhatsapp';

const FILTER_CHIPS: Array<{ key: LeadFilterKey; label: string }> = [
  { key: 'score70', label: 'Score 70+' },
  { key: 'noWebsite', label: 'No website' },
  { key: 'rating4Plus', label: 'Rating 4+' },
  { key: 'fewReviews', label: 'Few reviews (<50)' },
  { key: 'hasWhatsapp', label: 'Has WhatsApp' },
];

function formatHistoryDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function LeadScoutWorkspace({
  onBack,
  embedded = false,
}: {
  onBack?: () => void;
  embedded?: boolean;
}) {
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();

  const [query, setQuery] = useState('Jaipur ke gyms jinki website kharab hai');
  const [service, setService] = useState<LeadScoutService>('Website');
  const [maxLeads, setMaxLeads] = useState<number>(20);
  const [starting, setStarting] = useState(false);
  const [activeSearchId, setActiveSearchId] = useState<string | null>(null);
  const [activeQueryText, setActiveQueryText] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [parsed, setParsed] = useState<ParsedLeadQuery | null>(null);
  const [leads, setLeads] = useState<LeadScoutLead[]>([]);
  const [meta, setMeta] = useState<{
    cached: boolean;
    isDemo: boolean;
    creditsUsed: number;
  } | null>(null);
  const [error, setError] = useState('');

  // Results filters & search-in-results
  const [resultsSearch, setResultsSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<Record<LeadFilterKey, boolean>>({
    score70: false,
    noWebsite: false,
    rating4Plus: false,
    fewReviews: false,
    hasWhatsapp: false,
  });

  // Persistent localStorage state
  const [statusMap, setStatusMap] = useState<Record<string, LeadTrackerStatus>>(() =>
    loadLeadStatuses()
  );
  const [history, setHistory] = useState<LeadScoutHistoryItem[]>(() =>
    loadSearchHistory()
  );

  // Per-card UI state
  const [openBreakdowns, setOpenBreakdowns] = useState<Record<string, boolean>>({});
  const [openMessages, setOpenMessages] = useState<Record<string, boolean>>({});
  const [leadLang, setLeadLang] = useState<Record<string, 'hinglish' | 'english'>>({});
  const [leadTone, setLeadTone] = useState<Record<string, LeadMessageTone>>({});
  const [editedDrafts, setEditedDrafts] = useState<Record<string, string>>({});
  const [scoringRules, setScoringRules] = useState<ScoringRulesTable | null>(null);
  const [showScoringModal, setShowScoringModal] = useState(false);
  const [rulesTab, setRulesTab] = useState<'website_seo' | 'social_video'>('website_seo');

  const resetResultsUi = () => {
    setOpenBreakdowns({});
    setOpenMessages({});
    setEditedDrafts({});
    setResultsSearch('');
    setActiveFilters({
      score70: false,
      noWebsite: false,
      rating4Plus: false,
      fewReviews: false,
      hasWhatsapp: false,
    });
  };

  const handleSearch = async (
    e?: React.FormEvent,
    overrideQuery?: string,
    overrideService?: LeadScoutService,
    overrideMaxLeads?: number
  ) => {
    e?.preventDefault();
    const q = (overrideQuery ?? query).trim();
    const s = overrideService ?? service;
    const limit = overrideMaxLeads ?? maxLeads;
    if (!q) {
      toast('Enter a Hinglish or English search query', 'error');
      return;
    }
    setStarting(true);
    setError('');
    setActiveSearchId(null);
    setActiveQueryText(q);
    setParsed(null);
    setLeads([]);
    setMeta(null);
    resetResultsUi();
    try {
      const { searchId } = await startLeadScoutSearch(q, s, limit);
      setActiveSearchId(searchId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start search.';
      setError(msg);
      toast('Could not start search', 'error', msg);
    } finally {
      setStarting(false);
    }
  };

  const handleAgentComplete = (payload: {
    parsed?: ParsedLeadQuery;
    leads: LeadScoutLead[];
    creditsUsed: number;
    cached: boolean;
    isDemo: boolean;
  }) => {
    setActiveSearchId(null);
    const resolvedParsed = payload.parsed || parsed;
    if (payload.parsed) setParsed(payload.parsed);
    const sorted = [...payload.leads].sort(
      (a, b) => b.opportunityScore - a.opportunityScore
    );
    setLeads(sorted);
    setMeta({
      cached: payload.cached,
      isDemo: payload.isDemo,
      creditsUsed: payload.creditsUsed,
    });

    if (resolvedParsed && sorted.length > 0) {
      const wantRating4 =
        typeof resolvedParsed.minRating === 'number' &&
        resolvedParsed.minRating >= 4 &&
        sorted.some((l) => typeof l.rating === 'number' && l.rating >= 4);
      const wantFewReviews =
        typeof resolvedParsed.maxReviews === 'number' &&
        resolvedParsed.maxReviews > 0 &&
        sorted.some((l) => (l.reviews ?? 0) < 50);
      if (wantRating4 || wantFewReviews) {
        setActiveFilters((prev) => ({
          ...prev,
          rating4Plus: wantRating4,
          fewReviews: wantFewReviews,
        }));
      }

      const updatedHistory = saveSearchToHistory({
        query: activeQueryText || resolvedParsed.rawQuery || query,
        service: resolvedParsed.service || service,
        parsed: resolvedParsed,
        leads: sorted,
        isDemo: payload.isDemo,
      });
      setHistory(updatedHistory);
    }

    toast(
      `Found ${sorted.length} scored leads`,
      'success',
      payload.cached
        ? 'Served from 24h cache (0 credits)'
        : payload.isDemo
          ? 'Demo dataset active (0 credits)'
          : `${payload.creditsUsed} credits used`
    );
  };

  const handleAgentError = (msg: string) => {
    setActiveSearchId(null);
    setError(msg);
    toast('Search failed', 'error', msg);
  };

  const handleReopenHistory = (item: LeadScoutHistoryItem) => {
    setActiveSearchId(null);
    setError('');
    setQuery(item.query);
    setService(item.service);
    setParsed(item.parsed);
    setLeads(
      [...item.leads].sort((a, b) => b.opportunityScore - a.opportunityScore)
    );
    setMeta({
      cached: true,
      isDemo: item.isDemo,
      creditsUsed: 0,
    });
    resetResultsUi();
    toast('Loaded from saved history', 'success', 'Reopened locally · 0 credits used');
  };

  const handleDeleteHistoryItem = (id: string) => {
    setHistory(deleteSearchFromHistory(id));
    toast('Removed from saved searches', 'info');
  };

  const handleClearHistory = () => {
    setHistory(clearSearchHistory());
    toast('Search history cleared', 'info');
  };

  const handleStatusChange = (
    lead: LeadScoutLead,
    nextStatus: LeadTrackerStatus
  ) => {
    const updated = saveLeadStatus(lead, nextStatus);
    setStatusMap(updated);
    toast(`${lead.name} marked as ${nextStatus}`, 'success');
  };

  const copyText = async (text: string, label: string) => {
    const clean = text.trim();
    if (!clean) {
      toast('Nothing to copy yet', 'info');
      return;
    }
    try {
      await navigator.clipboard.writeText(clean);
      toast(`${label} copied`, 'success');
    } catch {
      toast(`Could not copy ${label.toLowerCase()}`, 'error');
    }
  };

  const handleReanalyze = async () => {
    if (leads.length === 0) return;
    setAnalyzing(true);
    try {
      const analyzed = await analyzeLeadScoutWebsites(leads);
      const activeService = parsed?.service ?? service;
      const [scored, messaged] = await Promise.all([
        scoreLeadScoutLeads(analyzed.leads, activeService),
        generateLeadScoutMessages(analyzed.leads, activeService),
      ]);
      const msgById = new Map(messaged.leads.map((l) => [l.id, l.messages]));
      const merged = scored.leads.map((l) => ({
        ...l,
        messages: msgById.get(l.id) || l.messages,
      }));
      const sorted = [...merged].sort(
        (a, b) => b.opportunityScore - a.opportunityScore
      );
      setLeads(sorted);
      setEditedDrafts({});
      setScoringRules(scored.rules);
      setMeta((prev) =>
        prev
          ? {
              ...prev,
              creditsUsed: prev.creditsUsed + analyzed.creditsUsed,
            }
          : prev
      );
      toast('Websites re-audited & scores refreshed', 'success');
    } catch (err) {
      toast('Re-audit failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleRescore = async () => {
    if (leads.length === 0) return;
    setScoring(true);
    try {
      const activeService = parsed?.service ?? service;
      const [scored, messaged] = await Promise.all([
        scoreLeadScoutLeads(leads, activeService),
        generateLeadScoutMessages(leads, activeService),
      ]);
      const msgById = new Map(messaged.leads.map((l) => [l.id, l.messages]));
      const merged = scored.leads.map((l) => ({
        ...l,
        messages: msgById.get(l.id) || l.messages,
      }));
      setLeads(
        [...merged].sort((a, b) => b.opportunityScore - a.opportunityScore)
      );
      setEditedDrafts({});
      setScoringRules(scored.rules);
      toast('Scores & pitches refreshed', 'success');
    } catch (err) {
      toast('Refresh failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setScoring(false);
    }
  };

  const handleDraftMessagesOnly = async (targetLead: LeadScoutLead) => {
    setDrafting(true);
    try {
      const activeService = parsed?.service ?? service;
      const res = await generateLeadScoutMessages([targetLead], activeService);
      const updatedMap = new Map(res.leads.map((l) => [l.id, l]));
      setLeads((prev) => prev.map((l) => updatedMap.get(l.id) || l));
      toast('Message drafted', 'success');
    } catch (err) {
      toast('Message generation failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setDrafting(false);
    }
  };

  const toggleMessagePanel = (lead: LeadScoutLead) => {
    const willOpen = !openMessages[lead.id];
    setOpenMessages((prev) => ({ ...prev, [lead.id]: willOpen }));
    if (willOpen && !lead.messages?.friendly?.hinglish) {
      void handleDraftMessagesOnly(lead);
    }
  };

  const openScoringGuide = async () => {
    const activeService = parsed?.service ?? service;
    setRulesTab(
      activeService === 'Social media' || activeService === 'Video editing'
        ? 'social_video'
        : 'website_seo'
    );
    setShowScoringModal(true);
    if (!scoringRules) {
      try {
        const res = await fetchLeadScoutScoringRules();
        setScoringRules(res.rules);
      } catch {
        // Handled cleanly in modal
      }
    }
  };

  const toggleFilter = (key: LeadFilterKey) => {
    setActiveFilters((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const clearAllFilters = () => {
    setResultsSearch('');
    setActiveFilters({
      score70: false,
      noWebsite: false,
      rating4Plus: false,
      fewReviews: false,
      hasWhatsapp: false,
    });
  };

  const anyFilterActive =
    resultsSearch.trim().length > 0 || Object.values(activeFilters).some(Boolean);

  const filteredLeads = useMemo(() => {
    const needle = resultsSearch.trim().toLowerCase();
    return [...leads]
      .sort((a, b) => b.opportunityScore - a.opportunityScore)
      .filter((lead) => {
        if (activeFilters.score70 && lead.opportunityScore < 70) return false;
        if (activeFilters.noWebsite && Boolean(lead.website)) return false;
        if (
          activeFilters.rating4Plus &&
          (typeof lead.rating !== 'number' || lead.rating < 4)
        ) {
          return false;
        }
        if (activeFilters.fewReviews && (lead.reviews ?? 0) >= 50) return false;
        if (activeFilters.hasWhatsapp && !(lead.isMobile && lead.whatsappUrl)) {
          return false;
        }
        if (needle) {
          const haystack = [
            lead.name,
            lead.category,
            lead.address,
            lead.locality,
            lead.city,
            lead.website,
            lead.phoneNormalized,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(needle)) return false;
        }
        return true;
      });
  }, [leads, activeFilters, resultsSearch]);

  useEffect(() => {
    if (!showScoringModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowScoringModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showScoringModal]);

  const handleExportCsv = () => {
    if (filteredLeads.length === 0) {
      toast('No matching leads to export', 'info');
      return;
    }
    const slug = parsed
      ? `leadscout-${parsed.city}-${parsed.category}`
      : 'leadscout-leads';
    downloadLeadsCsv(filteredLeads, statusMap, slug, editedDrafts, leadTone);
    toast(`Exported ${filteredLeads.length} leads to CSV`, 'success');
  };

  const isBusy = starting || Boolean(activeSearchId);

  return (
    <div
      className={
        embedded
          ? 'leadscout-shell space-y-6 text-slate-900 dark:text-slate-100'
          : 'leadscout-shell min-h-screen overflow-x-hidden bg-[#F6F8FB] dark:bg-[#070B14] text-slate-900 dark:text-slate-100'
      }
    >
      {!embedded && (
        <header className="sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-[#070B14]/90 backdrop-blur-sm">
          <div className="max-w-[1100px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span className="hidden sm:inline">Back</span>
                </button>
              )}
              <div className="min-w-0 truncate">
                <span className="text-lg font-bold tracking-tight text-slate-950 dark:text-white">
                  LeadScout
                </span>
                <span className="ml-2 text-xs font-medium text-blue-600 dark:text-blue-400">
                  India Lead Agent
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={openScoringGuide}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">How is this score calculated?</span>
                <span className="sm:hidden">Scoring</span>
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </header>
      )}

      <div className={embedded ? 'space-y-6' : 'max-w-[1100px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6'}>
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1.5">
            {embedded && (
              <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                LeadScout · Hinglish &amp; English AI Lead Agent
              </p>
            )}
            <h2
              className={
                embedded
                  ? 'text-xl sm:text-2xl font-bold tracking-tight text-slate-950 dark:text-white'
                  : 'text-2xl sm:text-4xl font-bold tracking-tight text-slate-950 dark:text-white'
              }
            >
              Find local Indian businesses that actually need your service.
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
              Type a Hinglish or English query, pick your freelance service, and watch LeadScout discover, audit, score, and draft WhatsApp-ready outreach.
            </p>
          </div>
          {embedded && (
            <button
              type="button"
              onClick={openScoringGuide}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              How is this score calculated?
            </button>
          )}
        </section>

        <section className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-4 sm:p-6 shadow-sm space-y-5">
          <form onSubmit={handleSearch} className="space-y-4">
            <div>
              <label
                htmlFor="leadscout-query"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-2"
              >
                Describe the clients you want to find
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="leadscout-query"
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="e.g. Jaipur ke gyms jinki website kharab hai"
                    className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070C17] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div className="shrink-0">
                  <label htmlFor="leadscout-max-leads" className="sr-only">
                    Number of leads
                  </label>
                  <select
                    id="leadscout-max-leads"
                    value={maxLeads}
                    onChange={(e) => setMaxLeads(Number(e.target.value))}
                    disabled={isBusy}
                    aria-label="Number of leads"
                    className="w-full sm:w-auto min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070C17] text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer disabled:opacity-60"
                  >
                    {LEAD_COUNT_OPTIONS.map((count) => (
                      <option key={count} value={count}>
                        {count} leads
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={isBusy}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm shadow-blue-600/20 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <Sparkles className="w-4 h-4" />
                  {isBusy ? 'Running Agent...' : 'Find Leads'}
                </button>
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                Service you offer
              </span>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Service picker">
                {SERVICES.map((item) => {
                  const active = service === item;
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setService(item)}
                      aria-pressed={active}
                      className={`min-h-[40px] px-4 py-2 rounded-xl border text-sm font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                        active
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                Try an example
              </span>
              <div className="flex flex-wrap gap-2">
                {EXAMPLE_CHIPS.map((ex) => (
                  <button
                    key={ex.query}
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setQuery(ex.query);
                      setService(ex.service);
                      void handleSearch(undefined, ex.query, ex.service);
                    }}
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer text-left disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    {ex.query}
                  </button>
                ))}
              </div>
            </div>
          </form>
        </section>

        {history.length > 0 && (
          <section
            aria-label="Saved searches and history"
            className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-4 sm:p-5 shadow-sm space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Saved searches ({history.length})
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
                  Reopen anytime at 0 credits
                </span>
              </div>
              <button
                type="button"
                onClick={handleClearHistory}
                className="min-h-[40px] px-2.5 text-xs font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-lg"
              >
                Clear history
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {history.slice(0, 6).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-50 dark:bg-[#070C17] p-2.5"
                >
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleReopenHistory(item)}
                    className="min-w-0 flex-1 text-left cursor-pointer disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-lg px-1.5 py-1"
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {item.query}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span>{item.service}</span>
                      <span>·</span>
                      <span>{item.leadCount} leads</span>
                      <span>·</span>
                      <span>{formatHistoryDate(item.createdAt)}</span>
                      {item.isDemo && (
                        <span className="text-amber-700 dark:text-amber-400 font-medium">
                          · Demo
                        </span>
                      )}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteHistoryItem(item.id)}
                    aria-label={`Delete saved search ${item.query}`}
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {activeSearchId && (
          <AgentTimelineView
            searchId={activeSearchId}
            onComplete={handleAgentComplete}
            onError={handleAgentError}
          />
        )}

        {error && !activeSearchId && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 p-4 text-sm text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void handleSearch()}
              className="min-h-[40px] px-4 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              Retry
            </button>
          </div>
        )}

        {!activeSearchId && parsed && meta && leads.length === 0 && !error && (
          <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-8 text-center space-y-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              No businesses matched that search
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Try broadening your city or category, or pick one of the example Hinglish prompts above.
            </p>
          </div>
        )}

        {!activeSearchId && parsed && meta && leads.length > 0 && (
          <motion.section
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold text-slate-950 dark:text-white">
                  {filteredLeads.length} of {leads.length} Leads for {parsed.category} in{' '}
                  {parsed.locality ? `${parsed.locality}, ` : ''}
                  {parsed.city}
                </h2>
                {meta.isDemo && (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    Demo data
                  </span>
                )}
                {meta.cached && (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
                    Cached · 0 credits
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">
                  Credits used: {meta.creditsUsed}
                </span>
                {leads.some((l) => Boolean(l.website)) && (
                  <button
                    type="button"
                    disabled={analyzing || scoring}
                    onClick={handleReanalyze}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    {analyzing ? 'Auditing...' : 'Re-audit Sites'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={scoring || analyzing}
                  onClick={handleRescore}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {scoring ? 'Refreshing...' : 'Refresh Scores'}
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </div>
            </div>

            {/* Search-in-results + Filter chips */}
            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-3.5 sm:p-4 shadow-sm space-y-3">
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="leadscout-filter-search"
                    type="text"
                    value={resultsSearch}
                    onChange={(e) => setResultsSearch(e.target.value)}
                    aria-label="Search within results"
                    placeholder="Filter results by business name, area, website, or phone..."
                    className="w-full min-h-[40px] pl-9 pr-9 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070C17] text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  {resultsSearch && (
                    <button
                      type="button"
                      onClick={() => setResultsSearch('')}
                      aria-label="Clear results search"
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center absolute right-0 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {anyFilterActive && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    Clear filters
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Lead filters">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
                  <Filter className="w-3.5 h-3.5" />
                  Filters:
                </span>
                {FILTER_CHIPS.map((chip) => {
                  const active = activeFilters[chip.key];
                  return (
                    <button
                      key={chip.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleFilter(chip.key)}
                      className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                        active
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {active && <Check className="w-3.5 h-3.5" />}
                      <span>{chip.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {filteredLeads.length === 0 ? (
              <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  No leads match the current filters
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  All {leads.length} leads are still saved. Reset filters to view them again.
                </p>
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredLeads.map((lead) => {
                  const activeLang = leadLang[lead.id] || 'hinglish';
                  const activeTone = leadTone[lead.id] || 'friendly';
                  const draftKey = `${lead.id}:${activeTone}:${activeLang}`;
                  const serverDraft = lead.messages?.[activeTone]?.[activeLang] || '';
                  const draftText = editedDrafts[draftKey] ?? serverDraft;

                  return (
                    <LeadCard
                      key={lead.id}
                      lead={lead}
                      status={getLeadStatus(lead, statusMap)}
                      onStatusChange={handleStatusChange}
                      breakdownOpen={Boolean(openBreakdowns[lead.id])}
                      onToggleBreakdown={() =>
                        setOpenBreakdowns((prev) => ({
                          ...prev,
                          [lead.id]: !prev[lead.id],
                        }))
                      }
                      messageOpen={Boolean(openMessages[lead.id])}
                      onToggleMessage={() => toggleMessagePanel(lead)}
                      activeLang={activeLang}
                      onLangChange={(lang) =>
                        setLeadLang((prev) => ({ ...prev, [lead.id]: lang }))
                      }
                      activeTone={activeTone}
                      onToneChange={(tone) =>
                        setLeadTone((prev) => ({ ...prev, [lead.id]: tone }))
                      }
                      draftText={draftText}
                      onDraftChange={(text) =>
                        setEditedDrafts((prev) => ({ ...prev, [draftKey]: text }))
                      }
                      drafting={drafting}
                      onCopyText={copyText}
                      onOpenScoringGuide={() => void openScoringGuide()}
                    />
                  );
                })}
              </div>
            )}
          </motion.section>
        )}
      </div>

      {showScoringModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="leadscout-scoring-title"
          onClick={() => setShowScoringModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-5 sm:p-6 shadow-xl max-h-[85vh] flex flex-col"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="leadscout-scoring-title"
                  className="text-lg font-bold text-slate-950 dark:text-white"
                >
                  How is this score calculated?
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Deterministic 0–100 score from one rule table tailored to your selected service.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowScoringModal(false)}
                aria-label="Close scoring guide"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 flex gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#070C17]">
              <button
                type="button"
                onClick={() => setRulesTab('website_seo')}
                className={`flex-1 min-h-[40px] px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  rulesTab === 'website_seo'
                    ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Website &amp; SEO (100 pts)
              </button>
              <button
                type="button"
                onClick={() => setRulesTab('social_video')}
                className={`flex-1 min-h-[40px] px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  rulesTab === 'social_video'
                    ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Social Media &amp; Video (100 pts)
              </button>
            </div>

            <div className="mt-4 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {(scoringRules?.[rulesTab] || []).map((rule) => (
                <div key={rule.ruleId} className="py-3 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      {rule.label}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {rule.condition}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-xs font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                    +{rule.maxPoints}
                  </span>
                </div>
              ))}
              {!scoringRules && (
                <p className="py-6 text-xs text-center text-slate-500 dark:text-slate-400">
                  Loading scoring table...
                </p>
              )}
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              <strong className="text-slate-700 dark:text-slate-200">Confidence levels:</strong> High = site checked &amp; reachable + phone listed; Medium = phone listed (no site or not checked yet); Low = no phone or site unreachable.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function LeadScoutApp({
  onBack,
  embedded = false,
}: {
  onBack?: () => void;
  embedded?: boolean;
}) {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <LeadScoutWorkspace onBack={onBack} embedded={embedded} />
      </MotionConfig>
    </ErrorBoundary>
  );
}
