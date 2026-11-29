import React from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Globe,
  HelpCircle,
  Instagram,
  MapPin,
  MessageCircle,
  MessageSquare,
  Phone,
  Star,
  X,
} from 'lucide-react';
import { safeHttpUrl, safeImageUrl } from '../lib/url';
import type {
  LeadMessageTone,
  LeadScoutLead,
  LeadTrackerStatus,
} from '../types/leadscout';

interface LeadCardProps {
  lead: LeadScoutLead;
  status: LeadTrackerStatus;
  onStatusChange: (lead: LeadScoutLead, nextStatus: LeadTrackerStatus) => void;
  breakdownOpen: boolean;
  onToggleBreakdown: () => void;
  messageOpen: boolean;
  onToggleMessage: () => void;
  activeLang: 'hinglish' | 'english';
  onLangChange: (lang: 'hinglish' | 'english') => void;
  activeTone: LeadMessageTone;
  onToneChange: (tone: LeadMessageTone) => void;
  draftText: string;
  onDraftChange: (text: string) => void;
  drafting: boolean;
  onCopyText: (text: string, label: string) => void;
  onOpenScoringGuide: () => void;
}

const TRACKER_STATUSES: LeadTrackerStatus[] = ['New', 'Contacted', 'Replied'];

function getScoreTier(score: number): {
  label: string;
  barClass: string;
  textClass: string;
} {
  if (score >= 70) {
    return {
      label: 'High opportunity',
      barClass: 'bg-emerald-600 dark:bg-emerald-500',
      textClass: 'text-emerald-700 dark:text-emerald-400',
    };
  }
  if (score >= 40) {
    return {
      label: 'Medium opportunity',
      barClass: 'bg-amber-600 dark:bg-amber-500',
      textClass: 'text-amber-700 dark:text-amber-400',
    };
  }
  return {
    label: 'Low opportunity',
    barClass: 'bg-slate-500 dark:bg-slate-400',
    textClass: 'text-slate-600 dark:text-slate-400',
  };
}

function getStatusBadgeStyle(status: LeadTrackerStatus): string {
  switch (status) {
    case 'Replied':
      return 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300';
    case 'Contacted':
      return 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300';
    default:
      return 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-slate-700 dark:text-slate-200';
  }
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function LeadCard({
  lead,
  status,
  onStatusChange,
  breakdownOpen,
  onToggleBreakdown,
  messageOpen,
  onToggleMessage,
  activeLang,
  onLangChange,
  activeTone,
  onToneChange,
  draftText,
  onDraftChange,
  drafting,
  onCopyText,
  onOpenScoringGuide,
}: LeadCardProps) {
  const tier = getScoreTier(lead.opportunityScore);
  const wordsCount = countWords(draftText);
  const waComposedUrl =
    lead.isMobile && lead.whatsappUrl && draftText.trim()
      ? `${lead.whatsappUrl}?text=${encodeURIComponent(draftText.trim())}`
      : lead.isMobile && lead.whatsappUrl
        ? lead.whatsappUrl
        : null;

  return (
    <article className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-4 sm:p-5 shadow-sm space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          {(() => {
            const primaryPhoto = safeImageUrl(lead.photoUrl || lead.websiteCheck?.imageUrl);
            return primaryPhoto ? (
              <img
                src={primaryPhoto}
                alt={lead.name}
                loading="lazy"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
                className="w-14 h-14 rounded-xl object-cover shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
              />
            ) : null;
          })()}
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-950 dark:text-white break-words">
                {lead.name}
              </h3>
              {lead.isDemo && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                  Demo
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 flex items-start gap-1.5 break-words">
              <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{lead.address || `${lead.locality ? `${lead.locality}, ` : ''}${lead.city}`}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3">
            <div>
              <label htmlFor={`status-${lead.id}`} className="sr-only">
                Outreach status for {lead.name}
              </label>
              <select
                id={`status-${lead.id}`}
                value={status}
                onChange={(e) =>
                  onStatusChange(lead, e.target.value as LeadTrackerStatus)
                }
                className={`min-h-[40px] px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${getStatusBadgeStyle(status)}`}
              >
                {TRACKER_STATUSES.map((opt) => (
                  <option key={opt} value={opt}>
                    Status: {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-baseline gap-1">
              <span
                className={`text-2xl font-extrabold font-mono tabular-nums ${tier.textClass}`}
              >
                {lead.opportunityScore}
              </span>
              <span className="text-xs text-slate-400 font-mono">/100</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 text-xs font-medium">
            <span className={tier.textClass}>{tier.label}</span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span
              className={`px-2 py-0.5 rounded-md capitalize ${
                lead.confidence === 'high'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : lead.confidence === 'medium'
                    ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                    : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
              }`}
            >
              {lead.confidence} confidence
            </span>
            {typeof lead.rating === 'number' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#070C17]">
                <Star className="w-3.5 h-3.5 text-amber-500" />
                {lead.rating} ({lead.reviews ?? 0})
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-200 ${tier.barClass}`}
          style={{ width: `${Math.max(4, Math.min(100, lead.opportunityScore))}%` }}
        />
      </div>

      {lead.explanation && (
        <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          {lead.explanation}
        </p>
      )}

      {(() => {
        const gallery = Array.from(
          new Set(
            [lead.photoUrl, ...(lead.photos || []), lead.websiteCheck?.imageUrl]
              .map((u) => safeImageUrl(u))
              .filter((u): u is string => Boolean(u))
          )
        ).slice(0, 10);
        if (gallery.length <= 1) return null;
        return (
          <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 pt-1">
            {gallery.map((src, idx) => (
              <img
                key={`${lead.id}-gal-${idx}`}
                src={src}
                alt={`${lead.name} photo ${idx + 1}`}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
                className="w-full h-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
              />
            ))}
          </div>
        );
      })()}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {(() => {
          const websiteHref = safeHttpUrl(lead.website, { allowBareDomain: true });
          return websiteHref ? (
            <a
              href={websiteHref}
              target="_blank"
              rel="noreferrer"
              className="min-h-[40px] max-w-full inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[230px] sm:max-w-[280px]">{lead.website}</span>
            </a>
          ) : (
            <span className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-medium">
              No website linked
            </span>
          );
        })()}

        {lead.phoneNormalized && (
          <>
            <span className="min-h-[40px] max-w-full inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#070C17] font-mono break-all">
              <Phone className="w-3.5 h-3.5 shrink-0" />
              <span>{lead.phoneNormalized}</span>
              <span className="text-[11px] text-slate-500 shrink-0">
                ({lead.isMobile ? 'Mobile' : 'Landline'})
              </span>
            </span>
            <button
              type="button"
              onClick={() => onCopyText(lead.phoneNormalized!, 'Phone')}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy Phone
            </button>
          </>
        )}

        <div className="flex flex-wrap items-center gap-2 sm:ml-auto w-full sm:w-auto">
          <button
            type="button"
            onClick={onToggleMessage}
            className="min-h-[40px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>{messageOpen ? 'Hide message' : 'Outreach message'}</span>
          </button>

          {lead.scoreBreakdown.length > 0 && (
            <button
              type="button"
              onClick={onToggleBreakdown}
              className="min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <span>Score breakdown</span>
              {breakdownOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {lead.websiteCheck && (
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
          {!lead.websiteCheck.checked ? (
            <span className="text-slate-500 dark:text-slate-400">
              {lead.websiteCheck.error || 'Not audited'}
            </span>
          ) : !lead.websiteCheck.reachable ? (
            <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
              <X className="w-3.5 h-3.5" />
              Website check failed: {lead.websiteCheck.error || 'Unreachable'}
            </span>
          ) : (
            <>
              {[
                { ok: lead.websiteCheck.hasHttps, label: 'HTTPS' },
                { ok: lead.websiteCheck.hasMobileViewport, label: 'Mobile' },
                {
                  ok: lead.websiteCheck.hasContactOrBookingForm,
                  label: 'Form / Booking',
                },
                { ok: lead.websiteCheck.hasSocialLinks, label: 'Social links' },
              ].map((chip) => (
                <span
                  key={chip.label}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border ${
                    chip.ok
                      ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {chip.ok ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                  {chip.label}
                </span>
              ))}
              {(() => {
                const igHref = safeHttpUrl(lead.websiteCheck.instagramUrl, { allowBareDomain: true });
                return igHref ? (
                  <a
                    href={igHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-500"
                  >
                    <Instagram className="w-3 h-3" />
                    Instagram
                  </a>
                ) : null;
              })()}
              {typeof lead.websiteCheck.approxResponseTimeMs === 'number' && (
                <span className="px-2 py-1 rounded-md bg-slate-100 dark:bg-[#070C17] text-slate-600 dark:text-slate-300 font-mono">
                  approx. {lead.websiteCheck.approxResponseTimeMs}ms
                </span>
              )}
            </>
          )}
        </div>
      )}

      {breakdownOpen && lead.scoreBreakdown.length > 0 && (
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Fired scoring rules ({lead.opportunityScore}/100)
            </span>
            <button
              type="button"
              onClick={onOpenScoringGuide}
              className="min-h-[40px] px-2 text-xs text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-md"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              How is this score calculated?
            </button>
          </div>
          <ul className="space-y-1.5">
            {lead.scoreBreakdown.map((item, idx) => (
              <li
                key={`${lead.id}-${item.ruleId || idx}`}
                className="flex items-start justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-slate-800 dark:text-slate-200">
                    {item.label}
                  </p>
                  {item.reason && (
                    <p className="text-slate-500 dark:text-slate-400">{item.reason}</p>
                  )}
                </div>
                <span className="font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                  +{item.points}/{item.maxPoints ?? item.max ?? item.points}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {messageOpen && (
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-1 rounded-lg bg-slate-100/90 dark:bg-[#070C17] border border-slate-200/70 dark:border-slate-800">
              {(['hinglish', 'english'] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => onLangChange(lang)}
                  className={`min-h-[40px] px-3 py-1 rounded-md text-xs font-medium capitalize cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    activeLang === lang
                      ? 'bg-white dark:bg-[#10182B] text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor={`tone-${lead.id}`} className="sr-only">
                Message tone
              </label>
              <select
                id={`tone-${lead.id}`}
                value={activeTone}
                onChange={(e) => onToneChange(e.target.value as LeadMessageTone)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <option value="short">Tone: Short</option>
                <option value="friendly">Tone: Friendly</option>
                <option value="formal">Tone: Formal</option>
              </select>

              <span
                className={`text-xs font-mono tabular-nums ${
                  wordsCount > 60
                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {wordsCount}/60 words
              </span>
            </div>
          </div>

          <textarea
            value={draftText}
            onChange={(e) => onDraftChange(e.target.value)}
            rows={3}
            aria-label={`Outreach draft for ${lead.name}`}
            placeholder={
              drafting ? 'Drafting outreach message...' : 'Edit your message before sending...'
            }
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#070C17] p-3 text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {waComposedUrl ? (
                <a
                  href={waComposedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Open WhatsApp</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {lead.phoneNormalized
                    ? 'Landline number — Copy only (no WhatsApp link)'
                    : 'No mobile number — Copy message only'}
                </span>
              )}

              <button
                type="button"
                onClick={() => onCopyText(draftText, 'Message')}
                className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy message</span>
              </button>
            </div>

            <span className="text-[11px] text-slate-400">
              Never auto-sends · opens WhatsApp draft for your review
            </span>
          </div>
        </div>
      )}
    </article>
  );
}
