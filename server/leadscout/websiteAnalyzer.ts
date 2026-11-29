import {
  canConsumeQuota,
  getCachedResult,
  getEffectiveProviderKey,
  isProviderEnabled,
  isSafePublicUrl,
  parseCredentialFormat,
  recordProviderUsage,
  setCachedResult,
} from '../providers/types.ts';
import type { RawMapLead, WebsiteCheck } from './types.ts';

const WEBSITE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SCRAPE_TIMEOUT_MS = 20000;

function emptyCheck(error?: string): WebsiteCheck {
  return {
    checked: false,
    reachable: false,
    https: false,
    mobileFriendly: false,
    hasContactForm: false,
    hasBooking: false,
    socialLinks: {},
    ...(error ? { error } : {}),
  };
}

function normalizeWebsiteUrl(rawUrl?: string): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  const trimmed = rawUrl.trim();
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withProto);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.hostname.endsWith('.example') || u.hostname === 'example.com') {
      return withProto;
    }
    return u.toString();
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mapScrapeHttpError(status: number): string {
  if (status === 202) return 'Scraper is still processing this site after retry (202).';
  if (status === 400) return 'Target website failed HTTPS/URL validation or redirected to an unreachable host (400).';
  if (status === 401) return 'Website scraper key is invalid or unauthorized (401).';
  if (status === 403) return 'Target site or scraper blocked access (403).';
  if (status === 404) return 'Website page returned not found (404).';
  if (status === 410) return 'Website page is no longer available (410).';
  if (status === 429) return 'Scraper rate limit reached (429).';
  if (status >= 500) return `Website scraper upstream error (HTTP ${status}).`;
  return `Website check failed (HTTP ${status}).`;
}

function extractFirstSocialLink(html: string, domainRegex: RegExp): string | undefined {
  const hrefRegex = /href\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRegex.exec(html)) !== null) {
    const href = match[1]?.trim();
    if (!href) continue;
    if (domainRegex.test(href)) {
      const cleaned = href.split('#')[0].slice(0, 220);
      if (/^https?:\/\//i.test(cleaned)) {
        return cleaned;
      }
      if (cleaned.startsWith('//')) {
        return `https:${cleaned}`;
      }
    }
  }
  return undefined;
}

function extractWebsiteImageUrl(html: string, finalUrl: string): string | undefined {
  const patterns = [
    /<meta[^>]+(?:property|name)\s*=\s*["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>/i,
    /<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*(?:property|name)\s*=\s*["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]*>/i,
    /<link[^>]+rel\s*=\s*["'](?:apple-touch-icon|icon|shortcut icon)["'][^>]*href\s*=\s*["']([^"']+)["'][^>]*>/i,
    /<link[^>]+href\s*=\s*["']([^"']+)["'][^>]*rel\s*=\s*["'](?:apple-touch-icon|icon|shortcut icon)["'][^>]*>/i,
  ];
  for (const rx of patterns) {
    const m = html.match(rx);
    const raw = m?.[1]?.trim();
    if (!raw || raw.startsWith('data:')) continue;
    try {
      const resolved = new URL(raw, finalUrl).toString();
      if (resolved.length <= 580 && isSafePublicUrl(resolved)) {
        return resolved;
      }
    } catch {
      // ignore invalid URL
    }
  }
  return undefined;
}

export function parseHtmlIntoWebsiteCheck(
  html: string,
  finalUrl: string,
  loadTimeMs: number
): WebsiteCheck {
  const isHttps = finalUrl.toLowerCase().startsWith('https://');
  const mobileFriendly =
    /<meta[^>]+name\s*=\s*["']viewport["'][^>]*>/i.test(html) ||
    /<meta[^>]+content\s*=\s*["'][^"']*width=device-width[^"']*["'][^>]*>/i.test(html);

  const hasFormTag = /<form\b/i.test(html);
  const hasInputControls =
    /<input[^>]+type\s*=\s*["']?(?:email|tel|text)["']?/i.test(html) || /<textarea\b/i.test(html);
  const hasContactForm = hasFormTag && hasInputControls;

  const hasBooking =
    /\b(book\s*now|book\s*(?:an?\s*)?(?:appointment|table|slot|session|trial|visit|class)|reserve\s*(?:a\s*)?(?:table|spot|slot)|calendly\.com|schedule\s*(?:a\s*)?(?:call|demo|visit)|free\s*trial)\b/i.test(
      html
    );

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]
    ? titleMatch[1]
        .replace(/&amp;/gi, '&')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140)
    : undefined;

  const instagram = extractFirstSocialLink(
    html,
    /(?:^|\/\/)(?:www\.)?instagram\.com\/(?!p\/|reel\/|explore\/)[a-zA-Z0-9._-]+/i
  );
  const facebook = extractFirstSocialLink(
    html,
    /(?:^|\/\/)(?:www\.|m\.)?facebook\.com\/(?!sharer|share\.php)[a-zA-Z0-9._-]+/i
  );
  const youtube = extractFirstSocialLink(
    html,
    /(?:^|\/\/)(?:www\.)?(?:youtube\.com\/(?:@|c\/|channel\/|user\/)|youtu\.be\/)[a-zA-Z0-9._-]+/i
  );
  const linkedin = extractFirstSocialLink(
    html,
    /(?:^|\/\/)(?:www\.)?linkedin\.com\/(?:company|in)\/[a-zA-Z0-9._-]+/i
  );
  const imageUrl = extractWebsiteImageUrl(html, finalUrl);

  return {
    checked: true,
    reachable: true,
    https: isHttps,
    mobileFriendly,
    hasContactForm,
    hasBooking,
    socialLinks: {
      ...(instagram ? { instagram } : {}),
      ...(facebook ? { facebook } : {}),
      ...(youtube ? { youtube } : {}),
      ...(linkedin ? { linkedin } : {}),
    },
    loadTimeMs,
    ...(title ? { title } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
}

export async function analyzeWebsiteWithCredits(
  rawUrl?: string,
  presetCheck?: WebsiteCheck
): Promise<{ check: WebsiteCheck; creditsUsed: number }> {
  if (presetCheck) {
    return { check: presetCheck, creditsUsed: 0 };
  }

  const normalizedUrl = normalizeWebsiteUrl(rawUrl);
  if (!normalizedUrl) {
    return { check: emptyCheck(), creditsUsed: 0 };
  }

  try {
    const parsed = new URL(normalizedUrl);
    if (parsed.hostname.endsWith('.example') || parsed.hostname === 'example.com') {
      return { check: emptyCheck('Demo domain skipped'), creditsUsed: 0 };
    }
  } catch {
    return { check: emptyCheck('Invalid website URL'), creditsUsed: 0 };
  }

  if (!isSafePublicUrl(normalizedUrl)) {
    return { check: emptyCheck('Non-public URL skipped'), creditsUsed: 0 };
  }

  const cacheKey = `leadscout:site:${normalizedUrl.toLowerCase()}`;
  const cached = getCachedResult<WebsiteCheck>(cacheKey);
  if (cached) {
    return { check: cached, creditsUsed: 0 };
  }

  if (!isProviderEnabled('scrapingdog')) {
    return {
      check: {
        ...emptyCheck('Website scraper provider is disabled'),
        https: normalizedUrl.startsWith('https://'),
      },
      creditsUsed: 0,
    };
  }

  const { key: rawKey, resolvedFrom } = getEffectiveProviderKey('scrapingdog', [
    'google_maps_search',
  ]);
  const cred = rawKey ? parseCredentialFormat(rawKey) : null;
  if (!cred || cred.mode === 'google_official' || !cred.apiKey) {
    return {
      check: {
        ...emptyCheck('Scrapingdog API key not configured for website audit'),
        https: normalizedUrl.startsWith('https://'),
      },
      creditsUsed: 0,
    };
  }

  if (!canConsumeQuota(resolvedFrom)) {
    return {
      check: {
        ...emptyCheck('Daily scraper quota reached'),
        https: normalizedUrl.startsWith('https://'),
      },
      creditsUsed: 0,
    };
  }

  const scrapeUrl = new URL('https://api.scrapingdog.com/scrape');
  scrapeUrl.searchParams.set('api_key', cred.apiKey);
  scrapeUrl.searchParams.set('url', normalizedUrl);
  scrapeUrl.searchParams.set('dynamic', 'false');

  const startedAt = Date.now();
  try {
    let res = await fetch(scrapeUrl.toString(), {
      signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS),
    });

    if (res.status === 202) {
      await sleep(3000);
      res = await fetch(scrapeUrl.toString(), {
        signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS),
      });
    }

    const loadTimeMs = Math.max(1, Date.now() - startedAt);

    if (res.status === 202 || !res.ok) {
      const msg = mapScrapeHttpError(res.status);
      recordProviderUsage(resolvedFrom, false, 0, msg, { endpoint: 'scrape' });
      const failedCheck: WebsiteCheck = {
        checked: true,
        reachable: false,
        https: normalizedUrl.startsWith('https://'),
        mobileFriendly: false,
        hasContactForm: false,
        hasBooking: false,
        socialLinks: {},
        loadTimeMs,
        error: msg,
      };
      setCachedResult(cacheKey, failedCheck, WEBSITE_CACHE_TTL_MS);
      return { check: failedCheck, creditsUsed: 0 };
    }

    const html = await res.text();
    recordProviderUsage(resolvedFrom, true, 1, undefined, { endpoint: 'scrape' });

    const finalUrl = res.headers.get('x-final-url') || normalizedUrl;
    const trimmedHtml = html.slice(0, 450_000);
    if (!trimmedHtml.trim()) {
      const emptyResult: WebsiteCheck = {
        checked: true,
        reachable: false,
        https: finalUrl.toLowerCase().startsWith('https://'),
        mobileFriendly: false,
        hasContactForm: false,
        hasBooking: false,
        socialLinks: {},
        loadTimeMs,
        error: 'Website returned empty HTML.',
      };
      setCachedResult(cacheKey, emptyResult, WEBSITE_CACHE_TTL_MS);
      return { check: emptyResult, creditsUsed: 1 };
    }

    const parsedCheck = parseHtmlIntoWebsiteCheck(trimmedHtml, finalUrl, loadTimeMs);
    setCachedResult(cacheKey, parsedCheck, WEBSITE_CACHE_TTL_MS);
    return { check: parsedCheck, creditsUsed: 1 };
  } catch (err) {
    const loadTimeMs = Math.max(1, Date.now() - startedAt);
    const isTimeout =
      err instanceof Error &&
      (err.name === 'TimeoutError' || err.name === 'AbortError' || /timeout|aborted/i.test(err.message));
    const msg = isTimeout ? 'Website check timed out after 20s.' : 'Could not reach website.';
    recordProviderUsage(resolvedFrom, false, 0, msg, { endpoint: 'scrape' });
    return {
      check: {
        checked: true,
        reachable: false,
        https: normalizedUrl.startsWith('https://'),
        mobileFriendly: false,
        hasContactForm: false,
        hasBooking: false,
        socialLinks: {},
        loadTimeMs,
        error: msg,
      },
      creditsUsed: 0,
    };
  }
}

export async function analyzeWebsite(url?: string): Promise<WebsiteCheck> {
  const { check } = await analyzeWebsiteWithCredits(url);
  return check;
}

function preScoreForAnalysis(lead: RawMapLead): number {
  let priority = 0;
  // Prioritize leads with a website we can inspect, or no website first?
  // Prompt rule: "picked by pre-score (no website first, then low rating, then low reviews)"
  if (!lead.website || !lead.website.trim()) {
    priority += 1000;
  } else {
    priority += 500;
  }
  const rating = typeof lead.rating === 'number' ? lead.rating : 4.0;
  priority += Math.round((5 - rating) * 40);
  const reviews = typeof lead.reviews === 'number' ? lead.reviews : 0;
  priority += Math.max(0, 200 - Math.min(200, reviews));
  return priority;
}

export function selectLeadIdsForAnalysis(leads: RawMapLead[], topN?: number): Set<string> {
  const limit = Math.max(1, Math.min(30, topN ?? (Number(process.env.ANALYZE_TOP_N) || 10)));
  const sorted = [...leads].sort((a, b) => preScoreForAnalysis(b) - preScoreForAnalysis(a));
  return new Set(sorted.slice(0, limit).map((l) => l.id));
}

export async function analyzeLeadsBatch(
  leads: RawMapLead[],
  options: {
    topN?: number;
    concurrency?: number;
    onProgress?: (lead: RawMapLead, check: WebsiteCheck, index: number, total: number, credits: number) => void;
  } = {}
): Promise<{ checksById: Map<string, WebsiteCheck>; totalCredits: number }> {
  const selectedIds = selectLeadIdsForAnalysis(leads, options.topN);
  const toAnalyze = leads.filter((l) => selectedIds.has(l.id));
  const total = toAnalyze.length;
  const concurrency = Math.max(1, Math.min(5, options.concurrency ?? 3));

  const checksById = new Map<string, WebsiteCheck>();
  for (const lead of leads) {
    if (!selectedIds.has(lead.id)) {
      checksById.set(lead.id, lead.presetCheck ? lead.presetCheck : emptyCheck('Skipped (beyond top analyzed limit)'));
    }
  }

  let cursor = 0;
  let completed = 0;
  let totalCredits = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= toAnalyze.length) return;
      const lead = toAnalyze[idx];
      const { check, creditsUsed } = await analyzeWebsiteWithCredits(lead.website, lead.presetCheck);
      totalCredits += creditsUsed;
      checksById.set(lead.id, check);
      completed += 1;
      options.onProgress?.(lead, check, completed, total, creditsUsed);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () => worker()));
  return { checksById, totalCredits };
}
