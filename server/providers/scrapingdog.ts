import type {
  BusinessLead,
  HiringOpportunity,
  JobEmploymentType,
  JobListing,
  JobWorkMode,
  ProviderId,
} from '../../src/types/domain.ts';
import {
  canConsumeQuota,
  getCachedResult,
  getEffectiveProviderKey,
  isProviderConfigured,
  isProviderEnabled,
  isSafePublicUrl,
  parseCredentialFormat,
  recordProviderUsage,
  sanitizeLeadId,
  setCachedResult,
} from './types.ts';

interface ScrapingdogMapsResult {
  title?: string;
  place_id?: string;
  data_id?: string;
  ludocid?: string;
  rating?: number;
  reviews?: number;
  type?: string;
  types?: string[];
  address?: string;
  phone?: string;
  website?: string;
  google_maps_url?: string;
  open_state?: string;
  hours?: string | string[];
  thumbnail?: string;
  thumbnail_url?: string;
  serpapi_thumbnail?: string;
  image?: string;
  photo?: string;
  photo_url?: string;
  main_image?: string;
  cover_photo?: string;
  photos?: unknown[];
  photos_sample?: unknown[];
  images?: unknown[];
  media?: unknown[];
  gps_coordinates?: {
    latitude?: number | string;
    longitude?: number | string;
  };
  coordinates?: {
    latitude?: number | string;
    longitude?: number | string;
    lat?: number | string;
    lng?: number | string;
  };
  latitude?: number | string;
  longitude?: number | string;
  lat?: number | string;
  lng?: number | string;
}

function toFiniteCoord(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const n = Number(val.trim());
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function extractCoordinatesFromPlace(item: ScrapingdogMapsResult): {
  latitude?: number;
  longitude?: number;
} {
  let lat =
    toFiniteCoord(item.gps_coordinates?.latitude) ??
    toFiniteCoord(item.coordinates?.latitude ?? item.coordinates?.lat) ??
    toFiniteCoord(item.latitude ?? item.lat);
  let lng =
    toFiniteCoord(item.gps_coordinates?.longitude) ??
    toFiniteCoord(item.coordinates?.longitude ?? item.coordinates?.lng) ??
    toFiniteCoord(item.longitude ?? item.lng);

  if ((lat === undefined || lng === undefined) && typeof item.google_maps_url === 'string') {
    const atMatch = item.google_maps_url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    const dataMatch = item.google_maps_url.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    const match = dataMatch || atMatch;
    if (match) {
      lat = Number(match[1]);
      lng = Number(match[2]);
    }
  }

  if (
    lat !== undefined &&
    lng !== undefined &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  ) {
    return { latitude: lat, longitude: lng };
  }
  return {};
}

interface ScrapingdogGoogleResult {
  position?: number;
  title?: string;
  link?: string;
  snippet?: string;
  displayed_link?: string;
}

interface ScrapingdogJobResult {
  job_id?: string;
  title?: string;
  company_name?: string;
  location?: string;
  via?: string;
  description?: string;
  source_link?: string;
  share_link?: string;
  thumbnail?: string;
  company_logo?: string;
  detected_extensions?: {
    posted_at?: string;
    schedule_type?: string;
    salary?: string;
    work_from_home?: boolean;
  };
  job_highlights?: Array<{ title?: string; items?: string[] }>;
  apply_options?: Array<{ title?: string; link?: string }>;
}

interface ScrapingdogLinkedInJobResult {
  job_position?: string;
  job_link?: string;
  job_id?: string;
  company_name?: string;
  company_profile?: string;
  job_location?: string;
  job_posting_date?: string;
  company_logo_url?: string;
  employment_type?: string;
  seniority_level?: string;
  job_description?: string;
  salary?: string;
}

function getCountryParams(country: string): {
  countryCode: string;
  googleDomain: string;
  linkedinGeoId: string;
} {
  const lower = (country || 'India').toLowerCase();
  if (lower.includes('india')) return { countryCode: 'in', googleDomain: 'google.co.in', linkedinGeoId: '102713980' };
  if (lower.includes('united kingdom') || lower === 'uk') {
    return { countryCode: 'uk', googleDomain: 'google.co.uk', linkedinGeoId: '101165590' };
  }
  if (lower.includes('canada')) return { countryCode: 'ca', googleDomain: 'google.ca', linkedinGeoId: '101174742' };
  if (lower.includes('australia')) return { countryCode: 'au', googleDomain: 'google.com.au', linkedinGeoId: '101452733' };
  if (lower.includes('germany')) return { countryCode: 'de', googleDomain: 'google.de', linkedinGeoId: '101282230' };
  if (lower.includes('singapore')) return { countryCode: 'sg', googleDomain: 'google.com.sg', linkedinGeoId: '102454443' };
  return { countryCode: 'us', googleDomain: 'google.com', linkedinGeoId: '103644278' };
}

const SCRAPINGDOG_TIMEOUT_MS = 40000;
const MAPS_TIMEOUT_MS = 30000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mapHttpStatusMessage(label: string, status: number): string {
  if (status === 401) return `${label}: Invalid or unauthorized API key (401).`;
  if (status === 403) return `${label}: Access forbidden or plan quota exceeded (403).`;
  if (status === 404) return `${label}: Endpoint or resource not found (404).`;
  if (status === 410) return `${label}: Search result expired or unavailable (410).`;
  if (status === 429) return `${label}: Rate limit reached (429). Please retry in a moment.`;
  return `${label} failed with HTTP ${status}.`;
}

function formatProviderError(label: string, err: unknown, fallback: string, timeoutSeconds = 40): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError' || /timeout|aborted/i.test(err.message)) {
      return `${label} timed out after ${timeoutSeconds}s while fetching live results. Please retry or narrow your query.`;
    }
    return err.message;
  }
  return fallback;
}

function extractConfirmedCredits(res: Response): number | null {
  const headerVal =
    res.headers.get('x-credits-remaining') ||
    res.headers.get('x-remaining-credits') ||
    res.headers.get('ratelimit-remaining');
  if (!headerVal) return null;
  const num = Number(headerVal);
  return Number.isFinite(num) ? num : null;
}

const GOOGLE_PLACE_PHOTO_NAME_RE = /^places\/[A-Za-z0-9_-]{3,160}\/photos\/[A-Za-z0-9_-]{3,240}$/;
const MAX_GOOGLE_PHOTOS = 10;

function normalizePhotoCandidate(raw: unknown): string | undefined {
  let candidate = '';
  if (typeof raw === 'string') {
    candidate = raw.trim();
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const val =
      obj.image ||
      obj.original ||
      obj.large ||
      obj.high_res ||
      obj.photo_url ||
      obj.url ||
      obj.link ||
      obj.photo ||
      obj.thumbnail ||
      obj.thumbnail_url ||
      obj.src;
    if (typeof val === 'string') {
      candidate = val.trim();
    }
  }
  if (!candidate || candidate.length > 580) return undefined;
  if (candidate.startsWith('/api/discovery/place-photo?')) return candidate;
  if (!isSafePublicUrl(candidate)) return undefined;
  return candidate;
}

function extractNormalizedPhotos(rawObj: any, limit = MAX_GOOGLE_PHOTOS): string[] {
  if (!rawObj || typeof rawObj !== 'object') return [];
  const candidates: unknown[] = [];
  for (const listKey of ['photos', 'photos_sample', 'images', 'media']) {
    if (Array.isArray(rawObj[listKey])) {
      candidates.push(...rawObj[listKey]);
    }
  }
  for (const singleKey of ['image', 'photo', 'photo_url', 'main_image', 'cover_photo', 'thumbnail', 'thumbnail_url', 'serpapi_thumbnail']) {
    if (rawObj[singleKey]) {
      candidates.push(rawObj[singleKey]);
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of candidates) {
    const clean = normalizePhotoCandidate(c);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function mapGooglePlacePhotos(photos: unknown, limit = MAX_GOOGLE_PHOTOS): string[] {
  if (!Array.isArray(photos)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const ph of photos) {
    const name = ph && typeof ph === 'object' ? String((ph as { name?: unknown }).name || '').trim() : '';
    if (!GOOGLE_PLACE_PHOTO_NAME_RE.test(name)) continue;
    const proxyUrl = `/api/discovery/place-photo?name=${encodeURIComponent(name)}`;
    if (proxyUrl.length <= 580 && !seen.has(proxyUrl)) {
      seen.add(proxyUrl);
      out.push(proxyUrl);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function mergeUniquePhotos(existing: Array<string | undefined>, incoming: Array<string | undefined>, limit = MAX_GOOGLE_PHOTOS): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const url of [...existing, ...incoming]) {
    if (!url) continue;
    const clean = url.trim();
    if (!clean || clean.length > 580 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

export async function fetchScrapingdogPlacePhotos(params: {
  dataId: string;
  apiKey: string;
  baseUrl?: string;
  resolvedFrom: ProviderId;
  limit?: number;
  signal?: AbortSignal;
}): Promise<{ photos: string[]; creditsUsed: number; cached: boolean; error?: string }> {
  const limit = Math.min(MAX_GOOGLE_PHOTOS, Math.max(1, params.limit || MAX_GOOGLE_PHOTOS));
  const cacheKey = `sd_gmaps_photos:${params.dataId}:${limit}`;
  const cached = getCachedResult<string[]>(cacheKey);
  if (cached) {
    return { photos: cached.slice(0, limit), creditsUsed: 0, cached: true };
  }

  if (!canConsumeQuota(params.resolvedFrom)) {
    return { photos: [], creditsUsed: 0, cached: false, error: 'Quota cap reached' };
  }

  let origin = 'https://api.scrapingdog.com';
  if (params.baseUrl) {
    try {
      origin = new URL(params.baseUrl).origin;
    } catch {
      // use default Scrapingdog origin
    }
  }

  const buildUrl = (pageToken?: string) => {
    const url = new URL(`${origin}/google_maps/photos`);
    url.searchParams.set('api_key', params.apiKey);
    url.searchParams.set('data_id', params.dataId);
    if (pageToken) {
      url.searchParams.set('next_page_token', pageToken);
    }
    return url.toString();
  };

  try {
    const timeoutSignal = params.signal
      ? AbortSignal.any([AbortSignal.timeout(12000), params.signal])
      : AbortSignal.timeout(12000);

    let res = await fetch(buildUrl(), { signal: timeoutSignal });
    if (res.status === 202) {
      await sleep(1800);
      res = await fetch(buildUrl(), { signal: timeoutSignal });
    }
    if (!res.ok) {
      const msg = mapHttpStatusMessage('Google Maps Photos', res.status);
      recordProviderUsage(params.resolvedFrom, false, 0, msg, { endpoint: 'google_maps/photos' });
      return { photos: [], creditsUsed: 0, cached: false, error: msg };
    }

    const data = (await res.json()) as {
      photos?: unknown[];
      images?: unknown[];
      results?: unknown[];
      message?: string;
      scrapingdog_pagination?: { next_page_token?: string };
    };

    if (data.message && !data.photos && !data.images && !data.results) {
      return { photos: [], creditsUsed: 0, cached: false, error: data.message };
    }

    recordProviderUsage(params.resolvedFrom, true, 1, undefined, {
      endpoint: 'google_maps/photos',
      confirmedRemainingCredits: extractConfirmedCredits(res),
    });

    const photos = extractNormalizedPhotos(
      {
        photos: data.photos,
        images: data.images,
        media: data.results,
      },
      limit
    );
    setCachedResult(cacheKey, photos, 24 * 60 * 60 * 1000);
    return { photos, creditsUsed: 1, cached: false };
  } catch (err) {
    const msg = formatProviderError('Google Maps Photos', err, 'Failed to fetch place photos', 12);
    return { photos: [], creditsUsed: 0, cached: false, error: msg };
  }
}

// ============================================================================
// A. GOOGLE_MAPS_SEARCH_API — Business & Locality Discovery
// ============================================================================

export async function searchScrapingdogMaps(params: {
  query: string;
  country: string;
  city: string;
  state?: string;
  locality?: string;
  category: string;
  service: string;
  pageToken?: string;
  page?: number;
  includePhotos?: boolean;
  signal?: AbortSignal;
}): Promise<{
  configured: boolean;
  enabled: boolean;
  leads: BusinessLead[];
  nextPageToken?: string;
  creditsUsed?: number;
  error?: string;
}> {
  if (!isProviderEnabled('google_maps_search') && !isProviderEnabled('scrapingdog')) {
    return {
      configured: isProviderConfigured('google_maps_search') || isProviderConfigured('scrapingdog'),
      enabled: false,
      leads: [],
      error: 'Google Maps Search provider is disabled by admin.',
    };
  }

  const { key: rawKey, resolvedFrom } = getEffectiveProviderKey('google_maps_search', ['scrapingdog']);
  if (!rawKey) {
    return {
      configured: false,
      enabled: true,
      leads: [],
      error: 'GOOGLE_MAPS_SEARCH_API is not configured. Add it in server secrets or Admin Data Sources.',
    };
  }
  if (!canConsumeQuota(resolvedFrom)) {
    return {
      configured: true,
      enabled: true,
      leads: [],
      error: 'Daily quota or budget cap reached for Google Maps Search.',
    };
  }

  const cred = parseCredentialFormat(rawKey);
  const localityPart = params.locality ? `${params.locality}, ` : '';
  const fullQuery = `${params.query || params.category} in ${localityPart}${params.city}${params.state ? `, ${params.state}` : ''}, ${params.country}`;

  // Branch 1: Official Google Places API (New) if secret is AIza...
  if (cred.mode === 'google_official') {
    try {
      const requestBody: Record<string, unknown> = {
        textQuery: fullQuery,
        maxResultCount: 20,
      };
      if (params.pageToken) {
        requestBody.pageToken = params.pageToken;
      }
      const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': cred.apiKey,
          'X-Goog-FieldMask':
            'places.id,places.displayName,places.formattedAddress,places.websiteUri,places.nationalPhoneNumber,places.googleMapsUri,places.rating,places.userRatingCount,places.primaryTypeDisplayName,places.location,places.photos,nextPageToken',
        },
        body: JSON.stringify(requestBody),
        signal: params.signal
          ? AbortSignal.any([AbortSignal.timeout(SCRAPINGDOG_TIMEOUT_MS), params.signal])
          : AbortSignal.timeout(SCRAPINGDOG_TIMEOUT_MS),
      });
      if (!res.ok) {
        const text = await res.text();
        const msg = `Google Maps Places Search HTTP ${res.status}: ${text.slice(0, 160)}`;
        recordProviderUsage(resolvedFrom, false, 0, msg, { endpoint: 'places:searchText' });
        return { configured: true, enabled: true, leads: [], creditsUsed: 0, error: msg };
      }
      const data = (await res.json()) as { places?: any[]; nextPageToken?: string };
      recordProviderUsage(resolvedFrom, true, 5, undefined, {
        endpoint: 'places:searchText',
        confirmedRemainingCredits: extractConfirmedCredits(res),
      });
      const now = new Date().toISOString();
      const leads: BusinessLead[] = (data.places || []).map((p, idx) => {
        const website = p.websiteUri ? String(p.websiteUri).slice(0, 390) : undefined;
        const phone = p.nationalPhoneNumber ? String(p.nationalPhoneNumber).slice(0, 55) : undefined;
        const hasWebsite = Boolean(website);
        const photos = mapGooglePlacePhotos(p.photos);
        return {
          id: sanitizeLeadId('gm_search', p.id, idx),
          businessName: String(p.displayName?.text || 'Unnamed Business').slice(0, 190),
          category: String(p.primaryTypeDisplayName?.text || params.category || 'Business').slice(0, 95),
          location: `${localityPart}${params.city}${params.state ? `, ${params.state}` : ''}`.slice(0, 190),
          address: p.formattedAddress ? String(p.formattedAddress).slice(0, 390) : undefined,
          country: params.country,
          state: params.state,
          city: params.city,
          locality: params.locality,
          website,
          publicPhone: phone,
          source: 'Google Maps Search',
          sourceUrl: p.googleMapsUri ? String(p.googleMapsUri).slice(0, 590) : undefined,
          providerId: p.id ? String(p.id).slice(0, 130) : undefined,
          photoUrl: photos[0],
          photos: photos.length > 0 ? photos : undefined,
          latitude: p.location?.latitude,
          longitude: p.location?.longitude,
          rating: p.rating,
          reviewCount: p.userRatingCount,
          hasWebsite,
          hasInstagram: false,
          opportunityScore: computeInitialHeuristicScore({
            hasWebsite,
            hasPhone: Boolean(phone),
            rating: p.rating,
            reviews: p.userRatingCount,
          }),
          confidenceScore: p.formattedAddress ? 88 : 70,
          suggestedServices: params.service ? [params.service] : ['Digital Presence Audit'],
          aiExplanation: hasWebsite
            ? `Listed on Google Maps Search with website (${website}). Potential client lead for ${params.service || 'digital optimization'} (not confirmed hiring).`
            : `Listed on Google Maps Search without a linked website. Potential client lead for ${params.service || 'web & digital presence'} (not confirmed hiring).`,
          isDemo: false,
          status: 'active',
          discoveredAt: now,
          lastVerifiedAt: now,
        };
      });
      return {
        configured: true,
        enabled: true,
        leads,
        nextPageToken: data.nextPageToken,
        creditsUsed: 5,
      };
    } catch (err) {
      const msg = formatProviderError('Google Maps Search', err, 'Google Maps Search request failed');
      recordProviderUsage(resolvedFrom, false, 0, msg, { endpoint: 'places:searchText' });
      return { configured: true, enabled: true, leads: [], creditsUsed: 0, error: msg };
    }
  }

  // Branch 2: Scrapingdog Google Maps endpoint (default)
  const { countryCode, googleDomain } = getCountryParams(params.country);
  const endpointBase = cred.baseUrl || 'https://api.scrapingdog.com/google_maps';
  const url = new URL(endpointBase);
  url.searchParams.set('api_key', cred.apiKey);
  url.searchParams.set('query', fullQuery);
  url.searchParams.set('country', countryCode);
  url.searchParams.set('domain', googleDomain);
  url.searchParams.set('language', 'en');
  if (typeof params.page === 'number' && params.page > 0) {
    url.searchParams.set('page', String(params.page));
  }

  try {
    const mapsSignal = params.signal
      ? AbortSignal.any([AbortSignal.timeout(MAPS_TIMEOUT_MS), params.signal])
      : AbortSignal.timeout(MAPS_TIMEOUT_MS);
    let res = await fetch(url.toString(), { signal: mapsSignal });
    if (res.status === 202) {
      await sleep(3000);
      res = await fetch(url.toString(), { signal: mapsSignal });
    }
    if (!res.ok) {
      const msg = mapHttpStatusMessage('Google Maps Search', res.status);
      recordProviderUsage(resolvedFrom, false, 0, msg, { endpoint: 'google_maps' });
      return { configured: true, enabled: true, leads: [], error: msg };
    }
    const data = (await res.json()) as {
      search_results?: ScrapingdogMapsResult[];
      local_results?: ScrapingdogMapsResult[];
      message?: string;
    };
    if (data.message && !data.search_results && !data.local_results) {
      recordProviderUsage(resolvedFrom, false, 0, data.message, { endpoint: 'google_maps' });
      return { configured: true, enabled: true, leads: [], error: data.message };
    }
    recordProviderUsage(resolvedFrom, true, 5, undefined, {
      endpoint: 'google_maps',
      confirmedRemainingCredits: extractConfirmedCredits(res),
    });
    const now = new Date().toISOString();
    const raw = Array.isArray(data.search_results)
      ? data.search_results
      : Array.isArray(data.local_results)
        ? data.local_results
        : [];

    const leads: BusinessLead[] = raw.slice(0, 20).map((item, idx) => {
      const hasWebsite = Boolean(item.website && item.website.trim().length > 0);
      const baseScore = computeInitialHeuristicScore({
        hasWebsite,
        hasPhone: Boolean(item.phone),
        rating: item.rating,
        reviews: item.reviews,
      });
      const fallbackMapsUrl = item.place_id
        ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(item.place_id)}`
        : undefined;
      const photos = extractNormalizedPhotos(item);
      const coords = extractCoordinatesFromPlace(item);
      return {
        id: sanitizeLeadId('gm_maps', item.place_id || item.data_id, idx),
        businessName: (item.title || 'Unnamed Business').slice(0, 190),
        category: (item.type || item.types?.[0] || params.category || 'Business').slice(0, 95),
        location: `${localityPart}${params.city}${params.state ? `, ${params.state}` : ''}`.slice(0, 190),
        address: item.address ? item.address.slice(0, 390) : undefined,
        country: params.country,
        state: params.state,
        city: params.city,
        locality: params.locality,
        website: item.website ? item.website.slice(0, 390) : undefined,
        publicPhone: item.phone ? item.phone.slice(0, 55) : undefined,
        source: 'Google Maps Search',
        sourceUrl: (item.google_maps_url || fallbackMapsUrl || '').slice(0, 590) || undefined,
        providerId: (item.place_id || item.data_id) ? String(item.place_id || item.data_id).slice(0, 130) : undefined,
        dataId: item.data_id ? String(item.data_id).slice(0, 140) : undefined,
        photoUrl: photos[0],
        photos: photos.length > 0 ? photos : undefined,
        latitude: coords.latitude,
        longitude: coords.longitude,
        rating: item.rating,
        reviewCount: item.reviews,
        openingHours: Array.isArray(item.hours) ? item.hours.slice(0, 7) : item.open_state ? [item.open_state] : undefined,
        hasWebsite,
        hasInstagram: false,
        opportunityScore: baseScore,
        confidenceScore: item.address ? 82 : 65,
        suggestedServices: params.service ? [params.service] : ['Digital Presence Audit'],
        aiExplanation: hasWebsite
          ? `Listed on Google Maps Search with website (${item.website}). Potential candidate for ${params.service || 'freelance'} optimization.`
          : `Listed on Google Maps Search without a linked website. Potential opportunity for ${params.service || 'web & digital presence'} services.`,
        isDemo: false,
        status: 'active',
        discoveredAt: now,
        lastVerifiedAt: now,
      };
    });

    let photoCreditsUsed = 0;
    if (params.includePhotos !== false && !params.signal?.aborted) {
      const toHydrate = leads.filter(
        (lead) => lead.dataId && (!lead.photos || lead.photos.length < 2)
      );
      const BATCH_SIZE = 5;
      for (let i = 0; i < toHydrate.length; i += BATCH_SIZE) {
        if (params.signal?.aborted || !canConsumeQuota(resolvedFrom)) break;
        const batch = toHydrate.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map(async (lead) => {
            const photoRes = await fetchScrapingdogPlacePhotos({
              dataId: lead.dataId!,
              apiKey: cred.apiKey,
              baseUrl: cred.baseUrl,
              resolvedFrom,
              limit: MAX_GOOGLE_PHOTOS,
              signal: params.signal,
            });
            return { lead, photoRes };
          })
        );
        for (const { lead, photoRes } of batchResults) {
          photoCreditsUsed += photoRes.creditsUsed;
          if (photoRes.photos.length > 0) {
            const merged = mergeUniquePhotos(photoRes.photos, lead.photos || [], MAX_GOOGLE_PHOTOS);
            lead.photoUrl = merged[0];
            lead.photos = merged;
          }
        }
      }
    }

    return { configured: true, enabled: true, leads, creditsUsed: 5 + photoCreditsUsed };
  } catch (err) {
    const msg = formatProviderError('Google Maps Search', err, 'Google Maps Search request failed', 30);
    recordProviderUsage(resolvedFrom, false, 0, msg, { endpoint: 'google_maps' });
    return { configured: true, enabled: true, leads: [], creditsUsed: 0, error: msg };
  }
}

// ============================================================================
// B. GOOGLE_MAPS_PLACES_API — Selective Business Enrichment (24h Cached)
// ============================================================================

export async function enrichPlaceWithGoogleMapsPlaces(params: {
  leadId?: string;
  providerId?: string;
  dataId?: string;
  businessName: string;
  city?: string;
  country?: string;
}): Promise<{
  configured: boolean;
  enabled: boolean;
  cached: boolean;
  enriched: Partial<BusinessLead> | null;
  error?: string;
}> {
  if (!isProviderEnabled('google_maps_places')) {
    return {
      configured: isProviderConfigured('google_maps_places'),
      enabled: false,
      cached: false,
      enriched: null,
      error: 'Google Maps Places API is disabled by admin.',
    };
  }

  const cacheKey = `places_enrich:${params.dataId || params.providerId || params.businessName}:${params.city || ''}`;
  const cached = getCachedResult<Partial<BusinessLead>>(cacheKey);
  if (cached) {
    return { configured: true, enabled: true, cached: true, enriched: cached };
  }

  const { key: rawKey, resolvedFrom } = getEffectiveProviderKey('google_maps_places', [
    'google_maps_search',
    'scrapingdog',
  ]);
  if (!rawKey) {
    return {
      configured: false,
      enabled: true,
      cached: false,
      enriched: null,
      error: 'GOOGLE_MAPS_PLACES_API is not configured.',
    };
  }
  if (!canConsumeQuota('google_maps_places')) {
    return {
      configured: true,
      enabled: true,
      cached: false,
      enriched: null,
      error: 'Daily quota or budget cap reached for Google Maps Places API.',
    };
  }

  const cred = parseCredentialFormat(rawKey);
  const trackId: ProviderId = resolvedFrom === 'google_maps_places' ? 'google_maps_places' : resolvedFrom;

  // Branch 1: Official Google Places API (New)
  if (cred.mode === 'google_official') {
    const placeId = params.providerId;
    if (!placeId) {
      return {
        configured: true,
        enabled: true,
        cached: false,
        enriched: null,
        error: 'No Google Place ID available on this record for Places API lookup.',
      };
    }
    try {
      const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
        headers: {
          'X-Goog-Api-Key': cred.apiKey,
          'X-Goog-FieldMask':
            'id,displayName,formattedAddress,nationalPhoneNumber,internationalPhoneNumber,websiteUri,googleMapsUri,primaryTypeDisplayName,regularOpeningHours,rating,userRatingCount,location,photos',
        },
        signal: AbortSignal.timeout(SCRAPINGDOG_TIMEOUT_MS),
      });
      if (!res.ok) {
        const text = await res.text();
        const msg = `Google Places API HTTP ${res.status}: ${text.slice(0, 160)}`;
        recordProviderUsage(trackId, false, 0, msg, { endpoint: 'places/details' });
        return { configured: true, enabled: true, cached: false, enriched: null, error: msg };
      }
      const p = (await res.json()) as any;
      recordProviderUsage(trackId, true, 5, undefined, {
        endpoint: 'places/details',
        confirmedRemainingCredits: extractConfirmedCredits(res),
      });
      const now = new Date().toISOString();
      const photos = mapGooglePlacePhotos(p.photos);
      const enriched: Partial<BusinessLead> = {
        businessName: p.displayName?.text || params.businessName,
        address: p.formattedAddress || undefined,
        publicPhone: p.internationalPhoneNumber || p.nationalPhoneNumber || undefined,
        website: p.websiteUri || undefined,
        hasWebsite: Boolean(p.websiteUri),
        sourceUrl: p.googleMapsUri || undefined,
        category: p.primaryTypeDisplayName?.text || undefined,
        photoUrl: photos[0],
        photos: photos.length > 0 ? photos : undefined,
        openingHours: Array.isArray(p.regularOpeningHours?.weekdayDescriptions)
          ? p.regularOpeningHours.weekdayDescriptions.slice(0, 7)
          : undefined,
        rating: typeof p.rating === 'number' ? p.rating : undefined,
        reviewCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : undefined,
        latitude: p.location?.latitude,
        longitude: p.location?.longitude,
        source: 'Google Maps Places',
        placesEnriched: true,
        placesEnrichedAt: now,
        lastVerifiedAt: now,
      };
      setCachedResult(cacheKey, enriched, 24 * 60 * 60 * 1000);
      return { configured: true, enabled: true, cached: false, enriched };
    } catch (err) {
      const msg = formatProviderError('Google Maps Places', err, 'Places lookup failed');
      recordProviderUsage(trackId, false, 0, msg, { endpoint: 'places/details' });
      return { configured: true, enabled: true, cached: false, enriched: null, error: msg };
    }
  }

  // Branch 2: Scrapingdog /google_maps/places
  const { countryCode } = getCountryParams(params.country || 'India');
  const url = new URL(cred.baseUrl || 'https://api.scrapingdog.com/google_maps/places');
  url.searchParams.set('api_key', cred.apiKey);
  if (params.dataId) {
    url.searchParams.set('data_id', params.dataId);
  } else if (params.providerId) {
    url.searchParams.set('place_id', params.providerId);
  } else {
    return {
      configured: true,
      enabled: true,
      cached: false,
      enriched: null,
      error: 'Place identifier (place_id or data_id) is missing on this record.',
    };
  }
  url.searchParams.set('country', countryCode);

  try {
    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(SCRAPINGDOG_TIMEOUT_MS) });
    if (!res.ok) {
      const text = await res.text();
      const msg = `Google Maps Places HTTP ${res.status}: ${text.slice(0, 160)}`;
      recordProviderUsage(trackId, false, 0, msg, { endpoint: 'google_maps/places' });
      return { configured: true, enabled: true, cached: false, enriched: null, error: msg };
    }
    const data = (await res.json()) as any;
    const place = data.place_results || data.local_results?.[0] || data;
    if (!place || data.message) {
      const msg = data.message || 'No detailed Places record returned by provider.';
      recordProviderUsage(trackId, false, 0, msg, { endpoint: 'google_maps/places' });
      return { configured: true, enabled: true, cached: false, enriched: null, error: msg };
    }
    recordProviderUsage(trackId, true, 5, undefined, {
      endpoint: 'google_maps/places',
      confirmedRemainingCredits: extractConfirmedCredits(res),
    });
    const now = new Date().toISOString();
    const hoursRaw = place.hours || place.operating_hours || place.opening_hours;
    const openingHours: string[] | undefined = Array.isArray(hoursRaw)
      ? hoursRaw.map(String).slice(0, 7)
      : typeof hoursRaw === 'object' && hoursRaw !== null
        ? Object.entries(hoursRaw).map(([d, h]) => `${d}: ${String(h)}`).slice(0, 7)
        : typeof place.open_state === 'string'
          ? [place.open_state]
          : undefined;

    let enrichedPhotos = extractNormalizedPhotos(place, MAX_GOOGLE_PHOTOS);
    const resolvedDataId = params.dataId || (typeof place.data_id === 'string' ? place.data_id : undefined);
    if (resolvedDataId && enrichedPhotos.length < MAX_GOOGLE_PHOTOS) {
      const sdPhotoRes = await fetchScrapingdogPlacePhotos({
        dataId: resolvedDataId,
        apiKey: cred.apiKey,
        baseUrl: cred.baseUrl,
        resolvedFrom: trackId,
        limit: MAX_GOOGLE_PHOTOS,
      });
      if (sdPhotoRes.photos.length > 0) {
        enrichedPhotos = mergeUniquePhotos(sdPhotoRes.photos, enrichedPhotos, MAX_GOOGLE_PHOTOS);
      }
    }

    const placeCoords = extractCoordinatesFromPlace(place as ScrapingdogMapsResult);
    const enriched: Partial<BusinessLead> = {
      businessName: place.title || params.businessName,
      address: place.address || undefined,
      publicPhone: place.phone || undefined,
      website: place.website || undefined,
      hasWebsite: Boolean(place.website),
      sourceUrl: place.google_maps_url || place.link || undefined,
      category: place.type || (Array.isArray(place.types) ? place.types[0] : undefined),
      dataId: resolvedDataId,
      photoUrl: enrichedPhotos[0],
      photos: enrichedPhotos.length > 0 ? enrichedPhotos : undefined,
      openingHours,
      rating: typeof place.rating === 'number' ? place.rating : undefined,
      reviewCount: typeof place.reviews === 'number' ? place.reviews : undefined,
      latitude: placeCoords.latitude,
      longitude: placeCoords.longitude,
      source: 'Google Maps Places',
      placesEnriched: true,
      placesEnrichedAt: now,
      lastVerifiedAt: now,
    };
    setCachedResult(cacheKey, enriched, 24 * 60 * 60 * 1000);
    return { configured: true, enabled: true, cached: false, enriched };
  } catch (err) {
    const msg = formatProviderError('Google Maps Places', err, 'Places lookup failed');
    recordProviderUsage(trackId, false, 0, msg, { endpoint: 'google_maps/places' });
    return { configured: true, enabled: true, cached: false, enriched: null, error: msg };
  }
}

export async function fetchGooglePlacePhotosOnDemand(params: {
  providerId?: string;
  dataId?: string;
  businessName?: string;
  limit?: number;
}): Promise<{
  configured: boolean;
  enabled: boolean;
  cached: boolean;
  photos: string[];
  error?: string;
}> {
  const limit = Math.min(MAX_GOOGLE_PHOTOS, Math.max(1, params.limit || MAX_GOOGLE_PHOTOS));
  if (!isProviderEnabled('google_maps_places') && !isProviderEnabled('google_maps_search') && !isProviderEnabled('scrapingdog')) {
    return { configured: true, enabled: false, cached: false, photos: [], error: 'Google Maps providers are disabled by admin.' };
  }

  const { key: rawKey, resolvedFrom } = getEffectiveProviderKey('google_maps_places', [
    'google_maps_search',
    'scrapingdog',
  ]);
  if (!rawKey) {
    return { configured: false, enabled: true, cached: false, photos: [], error: 'No Google Maps or Scrapingdog API key configured.' };
  }

  const cred = parseCredentialFormat(rawKey);
  if (cred.mode === 'google_official') {
    if (!params.providerId) {
      return { configured: true, enabled: true, cached: false, photos: [], error: 'Missing Google Place ID.' };
    }
    const cacheKey = `gp_photos:${params.providerId}:${limit}`;
    const cached = getCachedResult<string[]>(cacheKey);
    if (cached) {
      return { configured: true, enabled: true, cached: true, photos: cached.slice(0, limit) };
    }
    try {
      const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(params.providerId)}`, {
        headers: {
          'X-Goog-Api-Key': cred.apiKey,
          'X-Goog-FieldMask': 'photos',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        return { configured: true, enabled: true, cached: false, photos: [], error: `Google Places HTTP ${res.status}` };
      }
      const data = (await res.json()) as { photos?: unknown };
      const photos = mapGooglePlacePhotos(data.photos, limit);
      setCachedResult(cacheKey, photos, 24 * 60 * 60 * 1000);
      return { configured: true, enabled: true, cached: false, photos };
    } catch (err) {
      return {
        configured: true,
        enabled: true,
        cached: false,
        photos: [],
        error: formatProviderError('Google Places Photos', err, 'Failed to fetch Google photos', 12),
      };
    }
  }

  let dataId = params.dataId;
  if (!dataId && params.providerId && /^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(params.providerId)) {
    dataId = params.providerId;
  }

  if (dataId) {
    const res = await fetchScrapingdogPlacePhotos({
      dataId,
      apiKey: cred.apiKey,
      baseUrl: cred.baseUrl,
      resolvedFrom,
      limit,
    });
    return {
      configured: true,
      enabled: true,
      cached: res.cached,
      photos: res.photos,
      error: res.error,
    };
  }

  if (params.businessName && params.providerId) {
    const enriched = await enrichPlaceWithGoogleMapsPlaces({
      providerId: params.providerId,
      businessName: params.businessName,
    });
    return {
      configured: enriched.configured,
      enabled: enriched.enabled,
      cached: enriched.cached,
      photos: (enriched.enriched?.photos || []).slice(0, limit),
      error: enriched.error,
    };
  }

  return { configured: true, enabled: true, cached: false, photos: [] };
}

// ============================================================================
// PRESERVED EXISTING GOOGLE SEARCH SCRAPER (Reused for Scholarship Discovery)
// ============================================================================

const SCHOLARSHIP_SEARCH_TIMEOUT_MS = 20000;

export async function searchScrapingdogGoogle(params: {
  query: string;
  country: string;
  page?: number;
}): Promise<{
  configured: boolean;
  enabled: boolean;
  results: ScrapingdogGoogleResult[];
  error?: string;
}> {
  if (!isProviderEnabled('scrapingdog')) {
    return {
      configured: isProviderConfigured('scrapingdog'),
      enabled: false,
      results: [],
      error: 'Scrapingdog Google Search provider is disabled.',
    };
  }
  const { key: rawKey } = getEffectiveProviderKey('scrapingdog');
  if (!rawKey) {
    return {
      configured: false,
      enabled: true,
      results: [],
      error: 'SCRAPINGDOG_API_KEY is not configured.',
    };
  }
  if (!canConsumeQuota('scrapingdog')) {
    return {
      configured: true,
      enabled: true,
      results: [],
      error: 'Daily Scrapingdog quota or budget cap reached.',
    };
  }

  const cred = parseCredentialFormat(rawKey);
  const { countryCode, googleDomain } = getCountryParams(params.country);
  const url = new URL(cred.baseUrl || 'https://api.scrapingdog.com/google');
  url.searchParams.set('api_key', cred.apiKey);
  url.searchParams.set('query', params.query);
  url.searchParams.set('country', countryCode);
  url.searchParams.set('domain', googleDomain);
  url.searchParams.set('results', '10');
  url.searchParams.set('page', String(params.page ?? 0));

  try {
    let res = await fetch(url.toString(), { signal: AbortSignal.timeout(SCHOLARSHIP_SEARCH_TIMEOUT_MS) });
    if (res.status === 202) {
      await sleep(2000);
      res = await fetch(url.toString(), { signal: AbortSignal.timeout(SCHOLARSHIP_SEARCH_TIMEOUT_MS) });
    }
    if (!res.ok) {
      const text = await res.text();
      const msg = `Scrapingdog Search HTTP ${res.status}: ${text.slice(0, 160)}`;
      recordProviderUsage('scrapingdog', false, 0, msg, { endpoint: 'google' });
      return { configured: true, enabled: true, results: [], error: msg };
    }
    const data = (await res.json()) as {
      organic_results?: ScrapingdogGoogleResult[];
      organic_data?: ScrapingdogGoogleResult[];
      results?: ScrapingdogGoogleResult[];
      message?: string;
      error?: string;
    };
    const organic = Array.isArray(data.organic_results)
      ? data.organic_results
      : Array.isArray(data.organic_data)
        ? data.organic_data
        : Array.isArray(data.results)
          ? data.results
          : [];
    if ((data.message || data.error) && organic.length === 0) {
      const errMsg = data.message || data.error || 'Scrapingdog returned no results';
      recordProviderUsage('scrapingdog', false, 0, errMsg, { endpoint: 'google' });
      return { configured: true, enabled: true, results: [], error: errMsg };
    }
    recordProviderUsage('scrapingdog', true, 5, undefined, {
      endpoint: 'google',
      confirmedRemainingCredits: extractConfirmedCredits(res),
    });
    return {
      configured: true,
      enabled: true,
      results: organic,
    };
  } catch (err) {
    const msg = formatProviderError('Scrapingdog Google Search', err, 'Scrapingdog Search failed', 20);
    recordProviderUsage('scrapingdog', false, 0, msg, { endpoint: 'google' });
    return { configured: true, enabled: true, results: [], error: msg };
  }
}

// ============================================================================
// C. GOOGLE_JOBS_API — Unified Job Discovery Adapter
// ============================================================================

function normalizeEmploymentType(raw: string): JobEmploymentType {
  const s = raw.toLowerCase();
  if (s.includes('intern')) return 'Internship';
  if (s.includes('freelance')) return 'Freelance';
  if (s.includes('contract')) return 'Contract';
  if (s.includes('part-time') || s.includes('part time')) return 'Part-time';
  if (s.includes('full-time') || s.includes('full time')) return 'Full-time';
  return 'Not specified';
}

function normalizeWorkMode(raw: string, wfh?: boolean): JobWorkMode {
  if (wfh) return 'Remote';
  const s = raw.toLowerCase();
  if (s.includes('remote') || s.includes('work from home')) return 'Remote';
  if (s.includes('hybrid')) return 'Hybrid';
  if (s.includes('on-site') || s.includes('onsite') || s.includes('in-office')) return 'On-site';
  return 'Not specified';
}

function extractSkillsHeuristic(text: string): string[] {
  const known = [
    'React', 'Next.js', 'TypeScript', 'JavaScript', 'Node.js', 'Python', 'Tailwind CSS',
    'UI/UX', 'Figma', 'Adobe Premiere', 'After Effects', 'Photoshop', 'Illustrator',
    'SEO', 'Google Ads', 'Social Media', 'Content Writing', 'Cybersecurity', 'AWS',
    'Docker', 'Kubernetes', 'DevOps', 'Machine Learning', 'Data Analytics', 'SQL',
    'Flutter', 'React Native', 'Java', 'Go', 'GraphQL',
  ];
  const lower = text.toLowerCase();
  return known.filter((k) => lower.includes(k.toLowerCase())).slice(0, 10);
}

export async function searchGoogleJobsUnified(params: {
  query: string;
  country: string;
  location?: string;
  category?: string;
}): Promise<{
  configured: boolean;
  enabled: boolean;
  jobs: JobListing[];
  error?: string;
}> {
  if (!isProviderEnabled('google_jobs')) {
    return {
      configured: isProviderConfigured('google_jobs'),
      enabled: false,
      jobs: [],
      error: 'Google Jobs API is disabled by admin.',
    };
  }
  const { key: rawKey, resolvedFrom } = getEffectiveProviderKey('google_jobs', ['scrapingdog']);
  if (!rawKey) {
    return {
      configured: false,
      enabled: true,
      jobs: [],
      error: 'GOOGLE_JOBS_API is not configured. Add it in server secrets or Admin Data Sources.',
    };
  }
  if (!canConsumeQuota('google_jobs')) {
    return {
      configured: true,
      enabled: true,
      jobs: [],
      error: 'Daily quota or budget cap reached for Google Jobs API.',
    };
  }

  const cred = parseCredentialFormat(rawKey);
  const trackId: ProviderId = resolvedFrom === 'google_jobs' ? 'google_jobs' : resolvedFrom;
  const { countryCode } = getCountryParams(params.country);
  const cleanLoc = (params.location || '')
    .replace(new RegExp(`,?\\s*${params.country.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const buildQueryUrl = (q: string) => {
    const u = new URL(cred.baseUrl || 'https://api.scrapingdog.com/google_jobs');
    u.searchParams.set('api_key', cred.apiKey);
    u.searchParams.set('query', q.replace(/\s+/g, ' ').trim());
    u.searchParams.set('country', countryCode);
    return u.toString();
  };

  const primaryQuery = `${params.query} ${cleanLoc}`.trim();

  const fetchGoogleJobs = async (q: string) => {
    let r = await fetch(buildQueryUrl(q), { signal: AbortSignal.timeout(SCRAPINGDOG_TIMEOUT_MS) });
    if (r.status === 202) {
      await sleep(2500);
      r = await fetch(buildQueryUrl(q), { signal: AbortSignal.timeout(SCRAPINGDOG_TIMEOUT_MS) });
    }
    return r;
  };

  try {
    let res = await fetchGoogleJobs(primaryQuery);
    if (res.status === 400 && cleanLoc) {
      const hasJobWord = /\b(job|jobs|hiring|developer|editor|designer|manager|engineer|intern|trainer|specialist|freelance)\b/i.test(
        params.query
      );
      const retryQuery = hasJobWord ? params.query.trim() : `${params.query.trim()} jobs ${cleanLoc}`.trim();
      if (retryQuery && retryQuery.toLowerCase() !== primaryQuery.toLowerCase()) {
        res = await fetchGoogleJobs(retryQuery);
      }
    }
    if (!res.ok) {
      const text = await res.text();
      let detail = text.slice(0, 160);
      try {
        const parsedErr = JSON.parse(text) as { message?: string; error?: string };
        detail = parsedErr.message || parsedErr.error || detail;
      } catch {
        // plain text error
      }
      // Scrapingdog returns HTTP 400 "Something went wrong, please try again" when Google Jobs has no listings for a narrow query.
      if (res.status === 400 && /something went wrong/i.test(detail)) {
        recordProviderUsage(trackId, true, 0, undefined, { endpoint: 'google_jobs:empty' });
        return { configured: true, enabled: true, jobs: [] };
      }
      const msg = `Google Jobs HTTP ${res.status}: ${detail}`;
      recordProviderUsage(trackId, false, 0, msg, { endpoint: 'google_jobs' });
      return { configured: true, enabled: true, jobs: [], error: msg };
    }
    const data = (await res.json()) as { jobs_results?: Array<ScrapingdogJobResult | string>; message?: string };
    if (data.message && !data.jobs_results) {
      recordProviderUsage(trackId, false, 0, data.message, { endpoint: 'google_jobs' });
      return { configured: true, enabled: true, jobs: [], error: data.message };
    }
    recordProviderUsage(trackId, true, 5, undefined, {
      endpoint: 'google_jobs',
      confirmedRemainingCredits: extractConfirmedCredits(res),
    });

    const now = new Date().toISOString();
    const raw = (Array.isArray(data.jobs_results) ? data.jobs_results : []).filter(
      (item): item is ScrapingdogJobResult =>
        Boolean(item && typeof item === 'object' && !Array.isArray(item) && (item.title || item.company_name))
    );

    const jobs: JobListing[] = raw.slice(0, 20).map((job, idx) => {
      const applyLink = job.apply_options?.[0]?.link || job.source_link || job.share_link || '';
      const originalLink = job.source_link || job.share_link || applyLink;
      const desc = (job.description || job.title || '').slice(0, 3500);
      const schedule = job.detected_extensions?.schedule_type || '';
      const requirements = (job.job_highlights || [])
        .flatMap((h) => h.items || [])
        .slice(0, 8);
      const logoUrl =
        normalizePhotoCandidate(job.company_logo) || normalizePhotoCandidate(job.thumbnail);
      return {
        id: sanitizeLeadId('gj', job.job_id, idx),
        externalJobId: job.job_id ? String(job.job_id).slice(0, 120) : undefined,
        title: (job.title || 'Job Opportunity').slice(0, 220),
        company: (job.company_name || 'Company not specified').slice(0, 150),
        description: desc,
        requirements,
        skills: extractSkillsHeuristic(`${job.title || ''} ${desc}`),
        category: params.category || undefined,
        location: (job.location || params.location || 'Not specified').slice(0, 150),
        country: params.country,
        employmentType: normalizeEmploymentType(`${schedule} ${job.title || ''}`),
        workMode: normalizeWorkMode(
          `${job.location || ''} ${desc}`,
          job.detected_extensions?.work_from_home
        ),
        salary: job.detected_extensions?.salary ? job.detected_extensions.salary.slice(0, 110) : 'Not specified',
        postedDate: job.detected_extensions?.posted_at || 'Not specified',
        deadline: 'Not specified',
        sourceProvider: 'Google Jobs',
        companyLogoUrl: logoUrl,
        photoUrl: logoUrl,
        originalUrl: (originalLink || '').slice(0, 590) || 'Not available',
        applicationUrl: (applyLink || originalLink || '').slice(0, 590) || 'Not available',
        lastVerifiedAt: now,
        status: 'active',
        isDemo: false,
      };
    });

    return { configured: true, enabled: true, jobs };
  } catch (err) {
    const msg = formatProviderError('Google Jobs API', err, 'Google Jobs request failed');
    recordProviderUsage(trackId, false, 0, msg, { endpoint: 'google_jobs' });
    return { configured: true, enabled: true, jobs: [], error: msg };
  }
}

// Legacy wrapper preserved for existing HiringOpportunitiesView (`/api/discovery/opportunities`)
export async function searchScrapingdogJobs(params: {
  query: string;
  country: string;
  location?: string;
}): Promise<{
  configured: boolean;
  enabled: boolean;
  opportunities: HiringOpportunity[];
  error?: string;
}> {
  const res = await searchGoogleJobsUnified({
    query: params.query,
    country: params.country,
    location: params.location,
  });
  const opportunities: HiringOpportunity[] = res.jobs.slice(0, 15).map((j) => ({
    id: j.id,
    title: j.title,
    originalText: j.description,
    companyName: j.company !== 'Company not specified' ? j.company : undefined,
    skillsRequired: j.skills,
    budget: j.salary !== 'Not specified' ? j.salary : undefined,
    location: j.location !== 'Not specified' ? j.location : undefined,
    workMode: j.workMode !== 'Not specified' ? j.workMode : undefined,
    publishedAt: j.postedDate !== 'Not specified' ? j.postedDate : undefined,
    sourceName: j.sourceProvider,
    sourceUrl: j.originalUrl,
    photoUrl: j.companyLogoUrl || j.photoUrl,
    aiClassification:
      j.employmentType === 'Freelance'
        ? 'Freelance Project'
        : j.employmentType === 'Contract'
          ? 'Contract Work'
          : j.employmentType === 'Internship'
            ? 'Internship'
            : j.employmentType === 'Part-time'
              ? 'Part-Time Job'
              : 'Full-Time Job',
    confidenceScore: 76,
    isDemo: false,
    discoveredAt: j.lastVerifiedAt,
  }));
  return {
    configured: res.configured,
    enabled: res.enabled,
    opportunities,
    error: res.error,
  };
}

// ============================================================================
// D. LINKEDIN_JOBS_API — Separate LinkedIn Jobs Provider
// ============================================================================

export async function searchLinkedInJobs(params: {
  query: string;
  country: string;
  location?: string;
  category?: string;
  page?: number;
}): Promise<{
  configured: boolean;
  enabled: boolean;
  jobs: JobListing[];
  error?: string;
}> {
  if (!isProviderEnabled('linkedin_jobs')) {
    return {
      configured: isProviderConfigured('linkedin_jobs'),
      enabled: false,
      jobs: [],
      error: 'LinkedIn Jobs API is disabled by admin.',
    };
  }
  const { key: rawKey, resolvedFrom } = getEffectiveProviderKey('linkedin_jobs', ['scrapingdog']);
  if (!rawKey) {
    return {
      configured: false,
      enabled: true,
      jobs: [],
      error: 'LINKEDIN_JOBS_API is not configured. Add it in server secrets or Admin Data Sources.',
    };
  }
  if (!canConsumeQuota('linkedin_jobs')) {
    return {
      configured: true,
      enabled: true,
      jobs: [],
      error: 'Daily quota or budget cap reached for LinkedIn Jobs API.',
    };
  }

  const cred = parseCredentialFormat(rawKey);
  const trackId: ProviderId = resolvedFrom === 'linkedin_jobs' ? 'linkedin_jobs' : resolvedFrom;
  const { linkedinGeoId } = getCountryParams(params.country);
  const cleanLocation = (params.location || '')
    .replace(new RegExp(`,?\\s*${params.country.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '')
    .split(',')[0]
    .trim();

  const url = new URL(cred.baseUrl || 'https://api.scrapingdog.com/linkedinjobs/');
  url.searchParams.set('api_key', cred.apiKey);
  url.searchParams.set('field', params.query);
  url.searchParams.set('geoid', linkedinGeoId);
  if (cleanLocation) {
    url.searchParams.set('location', cleanLocation);
  }
  url.searchParams.set('page', String(params.page ?? 1));

  try {
    let res = await fetch(url.toString(), { signal: AbortSignal.timeout(SCRAPINGDOG_TIMEOUT_MS) });
    if (res.status === 202) {
      await sleep(2500);
      res = await fetch(url.toString(), { signal: AbortSignal.timeout(SCRAPINGDOG_TIMEOUT_MS) });
    }
    if (!res.ok) {
      const text = await res.text();
      const msg = `LinkedIn Jobs HTTP ${res.status}: ${text.slice(0, 160)}`;
      recordProviderUsage(trackId, false, 0, msg, { endpoint: 'linkedinjobs' });
      return { configured: true, enabled: true, jobs: [], error: msg };
    }
    const payload = (await res.json()) as
      | ScrapingdogLinkedInJobResult[]
      | { jobs?: ScrapingdogLinkedInJobResult[]; data?: ScrapingdogLinkedInJobResult[]; message?: string };

    if (!Array.isArray(payload) && payload.message && !payload.jobs && !payload.data) {
      recordProviderUsage(trackId, false, 0, payload.message, { endpoint: 'linkedinjobs' });
      return { configured: true, enabled: true, jobs: [], error: payload.message };
    }

    recordProviderUsage(trackId, true, 5, undefined, {
      endpoint: 'linkedinjobs',
      confirmedRemainingCredits: extractConfirmedCredits(res),
    });

    const rawList: ScrapingdogLinkedInJobResult[] = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.jobs)
        ? payload.jobs
        : Array.isArray(payload.data)
          ? payload.data
          : [];

    const now = new Date().toISOString();
    const jobs: JobListing[] = rawList.slice(0, 20).map((item, idx) => {
      const title = (item.job_position || 'LinkedIn Job Opportunity').slice(0, 220);
      const desc = (item.job_description || `${title} at ${item.company_name || 'Hiring Organization'}`).slice(0, 3500);
      const link = (item.job_link || '').slice(0, 590);
      const logoUrl = normalizePhotoCandidate(item.company_logo_url);
      return {
        id: sanitizeLeadId('li_job', item.job_id, idx),
        externalJobId: item.job_id ? String(item.job_id).slice(0, 120) : undefined,
        title,
        company: (item.company_name || 'Company not specified').slice(0, 150),
        description: desc,
        requirements: [],
        skills: extractSkillsHeuristic(`${title} ${desc}`),
        category: params.category || undefined,
        location: (item.job_location || params.location || 'Not specified').slice(0, 150),
        country: params.country,
        employmentType: normalizeEmploymentType(`${item.employment_type || ''} ${title}`),
        workMode: normalizeWorkMode(`${item.job_location || ''} ${title} ${desc}`),
        experienceLevel: item.seniority_level || undefined,
        salary: item.salary ? String(item.salary).slice(0, 110) : 'Not specified',
        postedDate: item.job_posting_date || 'Not specified',
        deadline: 'Not specified',
        sourceProvider: 'LinkedIn Jobs',
        companyLogoUrl: logoUrl,
        photoUrl: logoUrl,
        originalUrl: link || 'Not available',
        applicationUrl: link || 'Not available',
        lastVerifiedAt: now,
        status: 'active',
        isDemo: false,
      };
    });

    return { configured: true, enabled: true, jobs };
  } catch (err) {
    const msg = formatProviderError('LinkedIn Jobs API', err, 'LinkedIn Jobs request failed');
    recordProviderUsage(trackId, false, 0, msg, { endpoint: 'linkedinjobs' });
    return { configured: true, enabled: true, jobs: [], error: msg };
  }
}

function computeInitialHeuristicScore(input: {
  hasWebsite: boolean;
  hasPhone: boolean;
  rating?: number;
  reviews?: number;
}): number {
  let score = 45;
  if (!input.hasWebsite) score += 22;
  if (input.hasPhone) score += 10;
  if (typeof input.reviews === 'number' && input.reviews < 40) score += 12;
  else if (typeof input.reviews === 'number' && input.reviews >= 40) score += 6;
  if (typeof input.rating === 'number' && input.rating >= 3.5 && input.rating <= 4.4) score += 8;
  return Math.min(96, Math.max(20, score));
}
