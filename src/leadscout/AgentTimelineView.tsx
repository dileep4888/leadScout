import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Circle, Loader2 } from 'lucide-react';
import { motion } from 'motion/react';
import type {
  LeadScoutLead,
  LeadScoutStreamEvent,
  ParsedLeadQuery,
} from '../types/leadscout';
import { getLeadScoutSearchStatus } from './api';

interface AgentTimelineViewProps {
  searchId: string;
  onComplete: (payload: {
    parsed?: ParsedLeadQuery;
    leads: LeadScoutLead[];
    creditsUsed: number;
    cached: boolean;
    isDemo: boolean;
  }) => void;
  onError: (message: string) => void;
}

type StepStatus = 'pending' | 'running' | 'done' | 'error';

export function AgentTimelineView({
  searchId,
  onComplete,
  onError,
}: AgentTimelineViewProps) {
  const [steps, setSteps] = useState<{
    parse: StepStatus;
    maps: StepStatus;
    analyze: StepStatus;
    score: StepStatus;
  }>({
    parse: 'running',
    maps: 'pending',
    analyze: 'pending',
    score: 'pending',
  });

  const [parsed, setParsed] = useState<ParsedLeadQuery | undefined>();
  const [mapsMeta, setMapsMeta] = useState<{
    totalFound: number;
    isDemo: boolean;
    cached: boolean;
  } | null>(null);
  const [analyzingNow, setAnalyzingNow] = useState<{
    index: number;
    total: number;
    name: string;
  } | null>(null);
  const [analyzedCount, setAnalyzedCount] = useState(0);
  const [creditsUsed, setCreditsUsed] = useState(0);
  const [connectionMode, setConnectionMode] = useState<'sse' | 'polling'>('sse');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const onCompleteRef = useRef(onComplete);
  const onErrorRef = useRef(onError);
  onCompleteRef.current = onComplete;
  onErrorRef.current = onError;

  useEffect(() => {
    let closed = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let appliedCount = 0;
    let latestParsed: ParsedLeadQuery | undefined;
    let latestIsDemo = false;
    let latestCached = false;

    const handleEvent = (ev: LeadScoutStreamEvent) => {
      if (closed) return;
      switch (ev.type) {
        case 'parsed':
          latestParsed = ev.parsed;
          setParsed(ev.parsed);
          setSteps({
            parse: 'done',
            maps: 'running',
            analyze: 'pending',
            score: 'pending',
          });
          break;

        case 'maps_done':
          latestIsDemo = ev.isDemo;
          latestCached = ev.cached;
          setMapsMeta({
            totalFound: ev.totalFound,
            isDemo: ev.isDemo,
            cached: ev.cached,
          });
          if (!ev.cached && !ev.isDemo && ev.totalFound > 0) {
            setCreditsUsed((c) => Math.max(c, 5));
          }
          setSteps({
            parse: 'done',
            maps: 'done',
            analyze: ev.cached || ev.totalFound === 0 ? 'done' : 'running',
            score: ev.cached || ev.totalFound === 0 ? 'running' : 'pending',
          });
          break;

        case 'analyzing':
          setAnalyzingNow({
            index: ev.index,
            total: ev.total,
            name: ev.name,
          });
          setSteps((prev) => ({
            ...prev,
            maps: 'done',
            analyze: 'running',
          }));
          break;

        case 'analyzed':
          setAnalyzedCount(ev.index);
          if (typeof ev.creditsUsed === 'number') {
            setCreditsUsed(ev.creditsUsed);
          } else if (ev.lead.websiteCheck?.checked && !ev.lead.isDemo && !latestCached) {
            setCreditsUsed((c) => Math.max(c, 5 + ev.index));
          }
          if (ev.index >= ev.total) {
            setSteps((prev) => ({
              ...prev,
              analyze: 'done',
              score: 'running',
            }));
          }
          break;

        case 'done':
          setCreditsUsed(ev.creditsUsed);
          setSteps({
            parse: 'done',
            maps: 'done',
            analyze: 'done',
            score: 'done',
          });
          closed = true;
          onCompleteRef.current({
            parsed: latestParsed,
            leads: ev.leads,
            creditsUsed: ev.creditsUsed,
            cached: ev.cached,
            isDemo: ev.isDemo ?? latestIsDemo,
          });
          break;

        case 'error':
          setErrorMessage(ev.message);
          setSteps((prev) => ({
            parse: prev.parse === 'running' ? 'error' : prev.parse,
            maps: prev.maps === 'running' ? 'error' : prev.maps,
            analyze: prev.analyze === 'running' ? 'error' : prev.analyze,
            score: prev.score === 'running' ? 'error' : prev.score,
          }));
          closed = true;
          onErrorRef.current(ev.message);
          break;
      }
    };

    const startPolling = () => {
      if (pollTimer || closed) return;
      setConnectionMode('polling');

      const pollOnce = async () => {
        if (closed) return;
        try {
          const snap = await getLeadScoutSearchStatus(searchId);
          for (let i = appliedCount; i < snap.events.length; i++) {
            handleEvent(snap.events[i]);
            appliedCount = i + 1;
          }
          if (!closed && snap.status === 'done') {
            closed = true;
            setCreditsUsed(snap.creditsUsed);
            onCompleteRef.current({
              parsed: snap.parsed,
              leads: snap.leads,
              creditsUsed: snap.creditsUsed,
              cached: snap.cached,
              isDemo: snap.isDemo,
            });
          } else if (!closed && snap.status === 'error') {
            closed = true;
            onErrorRef.current(snap.error || 'LeadScout search failed.');
          }
        } catch {
          // Keep polling while job may still be running
        }
      };

      void pollOnce();
      pollTimer = setInterval(() => void pollOnce(), 1200);
    };

    let es: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      setConnectionMode('sse');
      es = new EventSource(`/api/leadscout/search/${encodeURIComponent(searchId)}/stream`);
      es.onmessage = (msg) => {
        try {
          const ev = JSON.parse(msg.data) as LeadScoutStreamEvent;
          appliedCount += 1;
          handleEvent(ev);
          if (ev.type === 'done' || ev.type === 'error') {
            es?.close();
          }
        } catch {
          // Ignore malformed stream frame
        }
      };
      es.onerror = () => {
        es?.close();
        if (!closed) {
          startPolling();
        }
      };
    } else {
      startPolling();
    }

    return () => {
      closed = true;
      es?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [searchId]);

  const rows: Array<{
    key: keyof typeof steps;
    title: string;
    detail: string;
  }> = [
    {
      key: 'parse',
      title: '1. Understanding Hinglish query',
      detail: parsed
        ? `${parsed.category} in ${parsed.locality ? `${parsed.locality}, ` : ''}${parsed.city} · Service: ${parsed.service}`
        : 'Extracting business category, city, locality, and intent...',
    },
    {
      key: 'maps',
      title: '2. Searching local businesses on Google Maps',
      detail: mapsMeta
        ? `${mapsMeta.totalFound} businesses discovered${mapsMeta.cached ? ' · Cached (0 credits)' : ''}${mapsMeta.isDemo ? ' · Demo data' : ''}`
        : 'Fetching verified public listings...',
    },
    {
      key: 'analyze',
      title: '3. Auditing business websites',
      detail: analyzingNow
        ? `Analyzing ${analyzingNow.index}/${analyzingNow.total} · ${analyzingNow.name}`
        : analyzedCount > 0
          ? `${analyzedCount} websites checked`
          : mapsMeta?.cached
            ? 'Reusing cached audit results'
            : 'Checking HTTPS, mobile viewport, forms, and social links...',
    },
    {
      key: 'score',
      title: '4. Scoring opportunities & drafting Hinglish/English pitches',
      detail: 'Applying service rules, grounded explanations, and <60-word outreach drafts...',
    },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-4"
    >
      <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-950 dark:text-white">
              LeadScout Agent Running
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {analyzingNow
                ? `Analyzing ${analyzingNow.index}/${analyzingNow.total}: ${analyzingNow.name}`
                : 'Executing live discovery pipeline...'}
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-[#070C17] font-mono tabular-nums text-slate-700 dark:text-slate-300">
              Credits used: {creditsUsed}
            </span>
            <span className="px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-medium uppercase">
              {connectionMode}
            </span>
          </div>
        </div>

        <ol className="space-y-3 border-l border-slate-200 dark:border-slate-800 ml-2 pl-4">
          {rows.map((row) => {
            const state = steps[row.key];
            return (
              <li key={row.key} className="flex items-start gap-3">
                <div className="mt-0.5 shrink-0">
                  {state === 'done' && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  )}
                  {state === 'running' && (
                    <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin" />
                  )}
                  {state === 'error' && (
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                  )}
                  {state === 'pending' && (
                    <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600" />
                  )}
                </div>
                <div className="min-w-0">
                  <p
                    className={`text-sm font-medium ${
                      state === 'pending'
                        ? 'text-slate-400 dark:text-slate-500'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {row.title}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                    {row.detail}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>

        {errorMessage && (
          <p className="text-xs text-rose-600 dark:text-rose-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            {errorMessage}
          </p>
        )}
      </div>

      {/* Skeleton loading cards while pipeline executes */}
      <div className="space-y-3" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <div
            key={n}
            className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-4 sm:p-5 space-y-3 animate-pulse"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="h-4 w-48 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-6 w-14 rounded bg-slate-200 dark:bg-slate-800" />
            </div>
            <div className="h-2 w-full rounded bg-slate-100 dark:bg-slate-800" />
            <div className="h-3 w-4/5 rounded bg-slate-100 dark:bg-slate-800" />
          </div>
        ))}
      </div>
    </motion.div>
  );
}
