import type {
  ScholarshipFundingType,
  ScholarshipRecord,
  ScholarshipSourceType,
  ScholarshipVerificationStatus,
} from '../../src/types/domain.ts';
import { isProviderConfigured, isProviderEnabled, isSafePublicUrl, sanitizeLeadId } from './types.ts';
import { searchScrapingdogGoogle } from './scrapingdog.ts';
import { searchBraveWeb } from './secondary.ts';

export function classifyScholarshipSource(rawUrl: string): {
  sourceType: ScholarshipSourceType;
  verificationLabel: ScholarshipVerificationStatus;
} {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (
      host.endsWith('.gov') ||
      host.endsWith('.gov.in') ||
      host.endsWith('.nic.in') ||
      host.endsWith('.gov.uk') ||
      host.endsWith('.gc.ca') ||
      host.endsWith('.gov.au') ||
      host.includes('scholarships.gov.in') ||
      host.includes('nsp.gov.in')
    ) {
      return { sourceType: 'Official Government Portal', verificationLabel: 'Pending Review' };
    }
    if (
      host.endsWith('.edu') ||
      host.endsWith('.edu.in') ||
      host.endsWith('.ac.in') ||
      host.endsWith('.ac.uk') ||
      host.endsWith('.edu.au') ||
      host.includes('university') ||
      host.includes('iit') ||
      host.includes('nit')
    ) {
      return { sourceType: 'Official University Source', verificationLabel: 'Pending Review' };
    }
    if (
      host.endsWith('.org') ||
      host.includes('foundation') ||
      host.includes('trust') ||
      host.includes('fulbright') ||
      host.includes('chevening') ||
      host.includes('daad') ||
      host.includes('inlak') ||
      host.includes('tata') ||
      host.includes('reliancefoundation') ||
      host.includes('buddy4study')
    ) {
      if (host.includes('buddy4study') || host.includes('scholarships.com') || host.includes('fastweb')) {
        return { sourceType: 'Secondary Source', verificationLabel: 'Unverified' };
      }
      return { sourceType: 'Official Scholarship Provider', verificationLabel: 'Pending Review' };
    }
    return { sourceType: 'Secondary Source', verificationLabel: 'Unverified' };
  } catch {
    return { sourceType: 'Unverified Source', verificationLabel: 'Unverified' };
  }
}

function stripHtmlToReadableText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return { title: title.slice(0, 220), text: cleaned.slice(0, 9000) };
}

export async function fetchOfficialScholarshipPageText(
  rawUrl: string,
  timeoutMs = 10000
): Promise<{ ok: boolean; title?: string; text?: string; error?: string }> {
  if (!isSafePublicUrl(rawUrl)) {
    return { ok: false, error: 'Blocked unsafe or non-public URL.' };
  }
  try {
    const res = await fetch(rawUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; ClientHuntAI-ScholarshipVerifier/1.0; +https://clienthunt.ai)',
        Accept: 'text/html,application/xhtml+xml,text/plain',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, error: `Source page returned HTTP ${res.status}` };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain') && !contentType.includes('xhtml')) {
      return { ok: false, error: `Unsupported content type (${contentType.slice(0, 40)})` };
    }
    const rawText = await res.text();
    const stripped = stripHtmlToReadableText(rawText.slice(0, 250000));
    if (stripped.text.length < 80) {
      return { ok: false, error: 'Page returned insufficient readable text (may require JS).' };
    }
    return { ok: true, title: stripped.title, text: stripped.text };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to fetch official scholarship page.',
    };
  }
}

function buildDeduplicatedScholarshipQuery(params: {
  query: string;
  country: string;
  state?: string;
  category?: string;
  educationLevel?: string;
  degree?: string;
  fundingType?: string;
  includeExtras?: boolean;
}): string {
  const parts: string[] = [];
  const base = params.query.replace(/\bofficial\s+portal\b|\bofficial\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (base) parts.push(base);

  const lowerJoin = () => parts.join(' ').toLowerCase();
  const appendIfMissing = (term: string | undefined) => {
    const clean = (term || '').trim();
    if (!clean) return;
    if (/^(all|all categories|all levels|any|not specified)$/i.test(clean)) return;
    const words = clean.toLowerCase().split(/[\s/&]+/).filter((w) => w.length > 1);
    const current = lowerJoin();
    if (words.length > 0 && words.every((w) => current.includes(w))) return;
    parts.push(clean);
  };

  if (params.includeExtras !== false) {
    if (params.category) {
      const catClean = params.category.replace('&', ' ').replace(/\s+/g, ' ').trim();
      appendIfMissing(catClean);
    }
    appendIfMissing(params.educationLevel);
    appendIfMissing(params.degree);
    appendIfMissing(params.fundingType);
    appendIfMissing(params.state);
  }

  appendIfMissing(params.country);

  if (!/\b(scholarship|scholarships|fellowship|fellowships|grant|grants|stipend|bursary|financial aid)\b/i.test(lowerJoin())) {
    parts.push('scholarships');
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 180);
}

export async function discoverScholarshipsViaGoogleSearch(params: {
  query: string;
  country: string;
  state?: string;
  category?: string;
  educationLevel?: string;
  degree?: string;
  fundingType?: string;
}): Promise<{
  configured: boolean;
  enabled: boolean;
  candidates: Array<{
    title: string;
    link: string;
    snippet: string;
    displayedLink?: string;
    sourceType: ScholarshipSourceType;
    sourceVerificationStatus: ScholarshipVerificationStatus;
  }>;
  providers: Array<{
    provider: string;
    configured: boolean;
    enabled: boolean;
    optional?: boolean;
    error?: string;
  }>;
  error?: string;
}> {
  const country = params.country?.trim() || 'India';
  const primaryQuery = buildDeduplicatedScholarshipQuery({
    query: params.query,
    country,
    state: params.state,
    category: params.category,
    educationLevel: params.educationLevel,
    degree: params.degree,
    fundingType: params.fundingType,
    includeExtras: true,
  });

  const providers: Array<{
    provider: string;
    configured: boolean;
    enabled: boolean;
    optional?: boolean;
    error?: string;
  }> = [];

  let rawItems: Array<{ title: string; link: string; snippet: string; displayedLink?: string }> = [];
  let primaryError: string | undefined;

  let res = await searchScrapingdogGoogle({
    query: primaryQuery,
    country,
  });

  if (res.configured && res.enabled && !res.error && res.results.length === 0) {
    const broaderQuery = buildDeduplicatedScholarshipQuery({
      query: params.query,
      country,
      includeExtras: false,
    });
    if (broaderQuery.toLowerCase() !== primaryQuery.toLowerCase()) {
      const retry = await searchScrapingdogGoogle({
        query: broaderQuery,
        country,
      });
      if (!retry.error && retry.results.length > 0) {
        res = retry;
      }
    }
  }

  providers.push({
    provider: 'Scrapingdog Google Search Scraper',
    configured: res.configured,
    enabled: res.enabled,
    error: res.error,
  });
  primaryError = res.error;

  for (const r of res.results) {
    if (r.link && r.title) {
      rawItems.push({
        title: r.title,
        link: r.link,
        snippet: r.snippet || '',
        displayedLink: r.displayed_link,
      });
    }
  }

  // Resilient fallback: if Scrapingdog failed or returned 0 results and Brave Search is configured, use Brave Search
  if (rawItems.length === 0 && isProviderConfigured('brave') && isProviderEnabled('brave')) {
    const braveQuery = buildDeduplicatedScholarshipQuery({
      query: params.query,
      country,
      category: params.category,
      includeExtras: true,
    });
    const braveRes = await searchBraveWeb(braveQuery);
    providers.push({
      provider: 'Brave Search (Fallback)',
      configured: braveRes.configured,
      enabled: braveRes.enabled,
      optional: true,
      error: braveRes.error,
    });
    for (const r of braveRes.results) {
      if (r.url && r.title) {
        rawItems.push({
          title: r.title,
          link: r.url,
          snippet: r.description || '',
          displayedLink: r.url,
        });
      }
    }
    if (rawItems.length > 0) {
      primaryError = undefined;
    }
  }

  if (rawItems.length === 0 && primaryError) {
    return {
      configured: res.configured,
      enabled: res.enabled,
      candidates: [],
      providers,
      error: primaryError,
    };
  }

  const seenUrls = new Set<string>();
  const candidates = [];
  for (const r of rawItems) {
    if (!r.link || !r.title || !isSafePublicUrl(r.link)) continue;
    const cleanUrl = r.link.split('#')[0];
    if (seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);
    const cls = classifyScholarshipSource(cleanUrl);
    candidates.push({
      title: r.title.slice(0, 220),
      link: cleanUrl,
      snippet: (r.snippet || '').slice(0, 600),
      displayedLink: r.displayedLink,
      sourceType: cls.sourceType,
      sourceVerificationStatus: cls.verificationLabel,
    });
  }

  // Sort official portals/universities ahead of secondary directories
  const rank = (t: ScholarshipSourceType) => {
    if (t === 'Official Government Portal') return 0;
    if (t === 'Official University Source') return 1;
    if (t === 'Official Scholarship Provider') return 2;
    if (t === 'Secondary Source') return 3;
    return 4;
  };
  candidates.sort((a, b) => rank(a.sourceType) - rank(b.sourceType));

  return {
    configured: true,
    enabled: true,
    candidates: candidates.slice(0, 12),
    providers,
  };
}

export function buildFallbackScholarshipFromSignal(
  candidate: {
    title: string;
    link: string;
    snippet: string;
    sourceType: ScholarshipSourceType;
    sourceVerificationStatus: ScholarshipVerificationStatus;
  },
  defaults: {
    country: string;
    state?: string;
    category?: ScholarshipRecord['category'];
    educationLevel?: string;
  },
  idx: number
): ScholarshipRecord {
  const now = new Date().toISOString();
  const isOfficial =
    candidate.sourceType === 'Official Government Portal' ||
    candidate.sourceType === 'Official University Source' ||
    candidate.sourceType === 'Official Scholarship Provider';
  let hostname = 'Provider Portal';
  try {
    hostname = new URL(candidate.link).hostname.replace(/^www\./, '');
  } catch {
    // ignore
  }

  const fundingType: ScholarshipFundingType = /full\s*fund|100%\s*tuition|fully\s*funded/i.test(
    `${candidate.title} ${candidate.snippet}`
  )
    ? 'Full Funding'
    : /partial|stipend|grant|tuition/i.test(`${candidate.title} ${candidate.snippet}`)
      ? 'Partial Funding'
      : 'Not specified';

  return {
    id: sanitizeLeadId('sch', hostname, idx),
    title: candidate.title,
    provider: hostname,
    description:
      candidate.snippet ||
      'Discovered via Search signal. Open the source page or run Verify Page to inspect full eligibility details.',
    category:
      defaults.category ||
      (candidate.sourceType === 'Official Government Portal'
        ? 'Government'
        : candidate.sourceType === 'Official University Source'
          ? 'University'
          : 'Private'),
    country: defaults.country || 'India',
    state: defaults.state || 'Not specified',
    eligibleLocations: [defaults.country || 'Not specified'],
    educationLevels:
      defaults.educationLevel && defaults.educationLevel !== 'All'
        ? [defaults.educationLevel]
        : ['Not specified'],
    degrees: ['Not specified'],
    courses: ['Not specified'],
    subjects: ['Not specified'],
    academicRequirements: 'Not specified',
    financialRequirements: 'Not specified',
    otherEligibilityCriteria: 'Verify full eligibility rules directly on the official provider page.',
    amount: 'Not specified',
    currency: 'Not specified',
    fundingType,
    benefits: [],
    startDate: 'Not specified',
    deadline: 'Not specified',
    requiredDocuments: [],
    applicationInstructions: 'Review requirements and apply directly through the linked source URL.',
    officialApplicationUrl: isOfficial ? candidate.link : 'Not specified',
    sourceUrl: candidate.link,
    sourceType: candidate.sourceType,
    sourceVerificationStatus: isOfficial ? 'Pending Review' : 'Unverified',
    publicationDate: 'Not specified',
    lastVerifiedAt: now,
    status: 'Open',
    verifiedFacts: [
      `Search signal title: ${candidate.title}`,
      `Source domain: ${hostname} (${candidate.sourceType})`,
    ],
    isDemo: false,
  };
}
