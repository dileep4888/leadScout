import type { BusinessLead } from '../../src/types/domain.ts';
import type { LeadScoutLead, ParsedLeadQuery, ParsedQuery } from '../../src/types/leadscout.ts';
import { searchScrapingdogMaps } from '../providers/scrapingdog.ts';
import {
  deduplicateBusinessLeads,
  getCachedResult,
  isProviderConfigured,
  isProviderEnabled,
  setCachedResult,
} from '../providers/types.ts';
import { getDemoBusinessLeads } from './demoData.ts';
import { normalizeService } from './parseQuery.ts';
import { normalizeIndianPhone } from './phone.ts';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function getMaxLeadsConfig(overrideMaxLeads?: number): number {
  if (typeof overrideMaxLeads === 'number' && Number.isFinite(overrideMaxLeads)) {
    return Math.min(100, Math.max(1, Math.floor(overrideMaxLeads)));
  }
  const raw = Number(process.env.MAX_LEADS);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 100) {
    return Math.floor(raw);
  }
  return 20;
}

export function isDemoModeEnabled(): boolean {
  if (String(process.env.DEMO_MODE || '').toLowerCase() === 'true') {
    return true;
  }
  const hasMapsKey =
    (isProviderConfigured('google_maps_search') && isProviderEnabled('google_maps_search')) ||
    (isProviderConfigured('scrapingdog') && isProviderEnabled('scrapingdog'));
  return !hasMapsKey;
}

export interface FindLeadsResult {
  leads: LeadScoutLead[];
  totalFound: number;
  cached: boolean;
  isDemo: boolean;
  demo: boolean;
  creditsUsed: number;
  error?: string;
}

function mapBusinessLeadToLeadScout(
  raw: BusinessLead,
  parsed: ParsedLeadQuery | ParsedQuery
): LeadScoutLead {
  const phoneInfo = normalizeIndianPhone(raw.publicPhone);
  const locality =
    raw.locality ||
    parsed.locality ||
    (raw.address ? raw.address.split(',')[0]?.trim() : undefined);
  const whatsappDigits = phoneInfo.whatsappUrl
    ? phoneInfo.whatsappUrl.replace('https://wa.me/', '')
    : undefined;

  return {
    id: raw.id,
    placeId: raw.providerId,
    name: raw.businessName,
    category: raw.category || parsed.category,
    address: raw.address,
    locality,
    city: raw.city || parsed.city,
    phoneRaw: phoneInfo.phoneRaw,
    phoneNormalized: phoneInfo.phoneNormalized,
    phone: phoneInfo.phoneNormalized,
    isMobile: phoneInfo.isMobile,
    whatsappUrl: phoneInfo.whatsappUrl,
    whatsappNumber: whatsappDigits,
    rating: typeof raw.rating === 'number' ? raw.rating : undefined,
    reviews: typeof raw.reviewCount === 'number' ? raw.reviewCount : undefined,
    website: raw.website,
    googleMapsUrl: raw.sourceUrl,
    mapsUrl: raw.sourceUrl,
    photoUrl: raw.photoUrl,
    photos: raw.photos,
    opportunityScore: raw.opportunityScore ?? (raw.website ? 55 : 78),
    scoreBreakdown: [],
    explanation:
      raw.aiExplanation ||
      (raw.website
        ? `Listed on Google Maps with website (${raw.website}).`
        : 'Listed on Google Maps with no linked website.'),
    confidence: phoneInfo.phoneRaw ? 'medium' : 'low',
    messages: {
      short: {
        hinglish: '',
        english: '',
        tone: 'short',
        source: 'template',
      },
      friendly: {
        hinglish: '',
        english: '',
        tone: 'friendly',
        source: 'template',
      },
      formal: {
        hinglish: '',
        english: '',
        tone: 'formal',
        source: 'template',
      },
    },
    isDemo: Boolean(raw.isDemo),
  };
}

function sanitizeLeadFinderError(message: string): string {
  const redacted = message
    .replace(/(api_key|key)=[^&\s]+/gi, '$1=[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]');
  if (/401/.test(redacted)) {
    return 'Maps provider API key was rejected (401). Check SCRAPINGDOG_API_KEY / GOOGLE_MAPS_SEARCH_API.';
  }
  if (/403/.test(redacted)) {
    return 'Maps provider access forbidden or quota exceeded (403).';
  }
  if (/429/.test(redacted)) {
    return 'Maps provider rate limit reached (429). Please retry in a moment.';
  }
  if (/202/.test(redacted)) {
    return 'Maps provider search did not complete after retry (202). Please retry.';
  }
  return redacted;
}

export async function findLeads(
  parsed: ParsedLeadQuery | ParsedQuery,
  options: { maxLeads?: number } = {}
): Promise<FindLeadsResult> {
  const maxLeads = getMaxLeadsConfig(options.maxLeads);
  const useDemo = isDemoModeEnabled();
  const canonicalService = normalizeService(parsed.service);

  const cacheKey = [
    'leadscout:maps:v1',
    useDemo ? 'demo' : 'live',
    parsed.city.toLowerCase(),
    (parsed.locality || '').toLowerCase(),
    parsed.category.toLowerCase(),
    maxLeads,
  ].join(':');

  const cached = getCachedResult<{
    leads: LeadScoutLead[];
    isDemo: boolean;
  }>(cacheKey);

  if (cached) {
    return {
      leads: cached.leads,
      totalFound: cached.leads.length,
      cached: true,
      isDemo: cached.isDemo,
      demo: cached.isDemo,
      creditsUsed: 0,
    };
  }

  if (useDemo) {
    const demoRaw = getDemoBusinessLeads(parsed, maxLeads);
    const deduped = deduplicateBusinessLeads(demoRaw).results.slice(0, maxLeads);
    const mapped = deduped.map((item) => mapBusinessLeadToLeadScout(item, parsed));
    setCachedResult(cacheKey, { leads: mapped, isDemo: true }, TWENTY_FOUR_HOURS_MS);
    return {
      leads: mapped,
      totalFound: mapped.length,
      cached: false,
      isDemo: true,
      demo: true,
      creditsUsed: 0,
    };
  }

  const queryPlans: Array<{ query: string; locality?: string }> = [
    { query: parsed.category, locality: parsed.locality || undefined },
  ];

  if (maxLeads > 20) {
    const extraPlans: Array<{ query: string; locality?: string }> = [];
    if (!parsed.locality && parsed.city.toLowerCase() === 'jaipur') {
      for (const loc of ['C-Scheme', 'Malviya Nagar', 'Vaishali Nagar', 'Mansarovar', 'Raja Park', 'Tonk Road']) {
        extraPlans.push({ query: parsed.category, locality: loc });
      }
    } else {
      if (parsed.locality) {
        extraPlans.push({ query: parsed.category, locality: undefined });
      }
      extraPlans.push({ query: `best ${parsed.category}`, locality: parsed.locality || undefined });
      extraPlans.push({ query: `top ${parsed.category}`, locality: parsed.locality || undefined });
      extraPlans.push({ query: `${parsed.category} center`, locality: undefined });
      extraPlans.push({ query: `${parsed.category} studio`, locality: undefined });
    }
    const maxPlans = Math.min(6, Math.ceil(maxLeads / 18));
    for (const plan of extraPlans) {
      if (queryPlans.length >= maxPlans) break;
      const dup = queryPlans.some(
        (existing) =>
          existing.query.toLowerCase() === plan.query.toLowerCase() &&
          (existing.locality || '') === (plan.locality || '')
      );
      if (!dup) queryPlans.push(plan);
    }
  }

  const collectedRaw: BusinessLead[] = [];
  let totalCreditsUsed = 0;
  let lastError: string | undefined;

  for (let pIdx = 0; pIdx < queryPlans.length; pIdx++) {
    const plan = queryPlans[pIdx];
    let nextPageToken: string | undefined;
    let pageNum = 0;
    const maxPagesPerPlan = maxLeads > 20 ? 3 : 1;

    while (pageNum < maxPagesPerPlan) {
      const prevUniqueCount = deduplicateBusinessLeads(collectedRaw).results.length;
      if (prevUniqueCount >= maxLeads) break;

      const mapsResult = await searchScrapingdogMaps({
        query: plan.query,
        country: 'India',
        city: parsed.city,
        locality: plan.locality,
        category: parsed.category,
        service: canonicalService,
        pageToken: nextPageToken,
        page: pageNum > 0 ? pageNum + 1 : undefined,
        includePhotos: maxLeads <= 20,
      });

      totalCreditsUsed += mapsResult.creditsUsed ?? (mapsResult.leads.length > 0 ? 5 : 0);
      if (mapsResult.error) {
        lastError = mapsResult.error;
      }
      if (mapsResult.leads.length === 0) {
        break;
      }

      collectedRaw.push(...mapsResult.leads);
      const nextUniqueCount = deduplicateBusinessLeads(collectedRaw).results.length;
      nextPageToken = mapsResult.nextPageToken;
      pageNum += 1;

      if (nextUniqueCount >= maxLeads) break;
      if (nextUniqueCount === prevUniqueCount && !nextPageToken) break;
      if (!nextPageToken && maxLeads <= 20) break;
      if (pageNum < maxPagesPerPlan) {
        await new Promise((r) => setTimeout(r, 800));
      }
    }

    if (deduplicateBusinessLeads(collectedRaw).results.length >= maxLeads) {
      break;
    }
  }

  if (lastError && collectedRaw.length === 0) {
    return {
      leads: [],
      totalFound: 0,
      cached: false,
      isDemo: false,
      demo: false,
      creditsUsed: 0,
      error: sanitizeLeadFinderError(lastError),
    };
  }

  const deduped = deduplicateBusinessLeads(collectedRaw).results.slice(0, maxLeads);
  const mapped = deduped.map((item) => mapBusinessLeadToLeadScout(item, parsed));

  if (mapped.length > 0) {
    setCachedResult(cacheKey, { leads: mapped, isDemo: false }, TWENTY_FOUR_HOURS_MS);
  }

  return {
    leads: mapped,
    totalFound: mapped.length,
    cached: false,
    isDemo: false,
    demo: false,
    creditsUsed: totalCreditsUsed,
    error: lastError ? sanitizeLeadFinderError(lastError) : undefined,
  };
}
