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

export function getMaxLeadsConfig(): number {
  const raw = Number(process.env.MAX_LEADS);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 50) {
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

export async function findLeads(parsed: ParsedLeadQuery | ParsedQuery): Promise<FindLeadsResult> {
  const maxLeads = getMaxLeadsConfig();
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

  const mapsResult = await searchScrapingdogMaps({
    query: parsed.category,
    country: 'India',
    city: parsed.city,
    locality: parsed.locality,
    category: parsed.category,
    service: canonicalService,
  });

  if (mapsResult.error && mapsResult.leads.length === 0) {
    return {
      leads: [],
      totalFound: 0,
      cached: false,
      isDemo: false,
      demo: false,
      creditsUsed: 0,
      error: sanitizeLeadFinderError(mapsResult.error),
    };
  }

  const deduped = deduplicateBusinessLeads(mapsResult.leads).results.slice(0, maxLeads);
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
    creditsUsed: 5,
    error: mapsResult.error ? sanitizeLeadFinderError(mapsResult.error) : undefined,
  };
}
