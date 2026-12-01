import express from 'express';
import path from 'node:path';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  type AuthenticatedRequest,
  createRateLimiter,
  requireAdmin,
  requireAuth,
} from './server/auth.ts';
import {
  analyzeBusinessWithGemini,
  classifyHiringPosts,
  clearAiTelemetry,
  evaluateScholarshipEligibility,
  extractScholarshipFromPageText,
  generateJobApplicationDraft,
  generatePitchWithGemini,
  getAiTelemetry,
  matchJobToFreelancer,
  parseScholarshipNaturalLanguageQuery,
  testGeminiConnection,
} from './server/ai.ts';
import { registerLeadScoutRoutes } from './server/leadscout/routes.ts';
import { registerRailwayRoutes } from './server/railwayRoutes.ts';
import {
  enrichPlaceWithGoogleMapsPlaces,
  fetchGooglePlacePhotosOnDemand,
  searchGoogleJobsUnified,
  searchLinkedInJobs,
  searchScrapingdogGoogle,
  searchScrapingdogJobs,
  searchScrapingdogMaps,
} from './server/providers/scrapingdog.ts';
import {
  buildFallbackScholarshipFromSignal,
  classifyScholarshipSource,
  discoverScholarshipsViaGoogleSearch,
  fetchOfficialScholarshipPageText,
} from './server/providers/scholarships.ts';
import {
  extractDomainEmailsFromWebsite,
  searchBraveWeb,
  searchFoursquarePlaces,
  searchOpenStreetMapBusinesses,
  verifyDomainWithHunter,
} from './server/providers/secondary.ts';
import {
  canConsumeQuota,
  clearFailedRequestLogs,
  clearSearchCache,
  deduplicateBusinessLeads,
  deduplicateJobListings,
  deduplicateOpportunities,
  extractDomain,
  getAllProviderHealth,
  getApiBudgetConfig,
  getCacheEntryCount,
  getCachedResult,
  getEffectiveProviderKey,
  getFailedRequestLogs,
  isProviderConfigured,
  isProviderEnabled,
  isSafePublicUrl,
  parseCredentialFormat,
  recordProviderUsage,
  sanitizeLeadId,
  setApiBudgetCap,
  setCachedResult,
  updateProviderConfig,
} from './server/providers/types.ts';
import type {
  BusinessLead,
  EducationInstitution,
  HiringOpportunity,
  JobListing,
  ProviderId,
  ScholarshipRecord,
} from './src/types/domain.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

const discoveryLimiter = createRateLimiter('discovery', 20, 60 * 1000);
const aiLimiter = createRateLimiter('ai', 25, 60 * 1000);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // Same-origin cached map tile proxy (avoids third-party blank/watermark tiles & iframe referrer blocks)
  const mapTileCache = new Map<string, { buf: Buffer; contentType: string; expiresAt: number }>();
  const MAP_TILE_TTL_MS = 24 * 60 * 60 * 1000;
  const MAP_TILE_MAX_ENTRIES = 1500;

  app.get('/api/map/tiles/:z/:x/:y.png', async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 0 ||
      z > 19
    ) {
      res.status(400).send('Invalid tile coordinates');
      return;
    }
    const maxCoord = 1 << z;
    if (x < 0 || x >= maxCoord || y < 0 || y >= maxCoord) {
      res.status(400).send('Tile coordinates out of range');
      return;
    }

    const cacheKey = `${z}/${x}/${y}`;
    const now = Date.now();
    const cached = mapTileCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(cached.buf);
      return;
    }

    const sources = [
      {
        url: `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
        headers: {
          'User-Agent': 'ClientHuntAI/1.0 (https://clienthunt.ai)',
          Accept: 'image/png,image/webp,image/*,*/*;q=0.8',
        },
      },
      {
        url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
        headers: {
          'User-Agent': 'ClientHuntAI/1.0 (https://clienthunt.ai)',
          Accept: 'image/jpeg,image/png,image/*,*/*;q=0.8',
        },
      },
    ];

    for (const src of sources) {
      try {
        const upstream = await fetch(src.url, {
          headers: src.headers,
          signal: AbortSignal.timeout(8000),
        });
        if (!upstream.ok || upstream.headers.get('x-blocked')) {
          continue;
        }
        const contentType = upstream.headers.get('content-type') || 'image/png';
        if (!contentType.startsWith('image/')) {
          continue;
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.length < 100) {
          continue;
        }
        if (mapTileCache.size >= MAP_TILE_MAX_ENTRIES) {
          const oldestKey = mapTileCache.keys().next().value;
          if (oldestKey) mapTileCache.delete(oldestKey);
        }
        mapTileCache.set(cacheKey, {
          buf,
          contentType,
          expiresAt: now + MAP_TILE_TTL_MS,
        });
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.send(buf);
        return;
      } catch {
        // try next upstream tile server
      }
    }

    res.status(502).send('Map tile temporarily unavailable');
  });

  // Public provider readiness flags (never exposes keys)
  app.get('/api/providers/public-status', (_req, res) => {
    res.json({
      googleMapsSearchConfigured:
        (isProviderConfigured('google_maps_search') && isProviderEnabled('google_maps_search')) ||
        (isProviderConfigured('scrapingdog') && isProviderEnabled('scrapingdog')),
      googleMapsPlacesConfigured:
        (isProviderConfigured('google_maps_places') && isProviderEnabled('google_maps_places')) ||
        (isProviderConfigured('google_maps_search') && isProviderEnabled('google_maps_search')) ||
        (isProviderConfigured('scrapingdog') && isProviderEnabled('scrapingdog')),
      googleJobsConfigured:
        (isProviderConfigured('google_jobs') && isProviderEnabled('google_jobs')) ||
        (isProviderConfigured('scrapingdog') && isProviderEnabled('scrapingdog')),
      linkedinJobsConfigured:
        (isProviderConfigured('linkedin_jobs') && isProviderEnabled('linkedin_jobs')) ||
        (isProviderConfigured('scrapingdog') && isProviderEnabled('scrapingdog')),
      scrapingdogConfigured: isProviderConfigured('scrapingdog') && isProviderEnabled('scrapingdog'),
      openstreetmapEnabled: isProviderEnabled('openstreetmap'),
      foursquareConfigured: isProviderConfigured('foursquare') && isProviderEnabled('foursquare'),
      hunterConfigured: isProviderConfigured('hunter') && isProviderEnabled('hunter'),
      braveConfigured: isProviderConfigured('brave') && isProviderEnabled('brave'),
      geminiConfigured: isProviderConfigured('gemini') && isProviderEnabled('gemini'),
    });
  });

  // =========================================================================
  // 1. BUSINESS LEAD DISCOVERY & SELECTIVE PLACES ENRICHMENT
  // =========================================================================
  app.post('/api/discovery/businesses', requireAuth, discoveryLimiter, async (req, res) => {
    try {
      const {
        query = '',
        country = 'India',
        state = 'Rajasthan',
        city = 'Jaipur',
        area = '',
        locality = '',
        category = 'Restaurants',
        service = 'Social Media Management',
        includeOsm = true,
        includeFoursquare = false,
      } = req.body || {};

      const cleanCity = String(city).trim().slice(0, 80) || 'Jaipur';
      const cleanCategory = String(category).trim().slice(0, 80) || 'Businesses';
      const cleanService = String(service).trim().slice(0, 100);
      const cleanLocality = String(locality || area).trim().slice(0, 80);
      const locationCity = cleanLocality ? `${cleanLocality}, ${cleanCity}` : cleanCity;
      const searchQuery = String(query).trim().slice(0, 120) || cleanCategory;

      const providerStateKey = `${isProviderConfigured('google_maps_search')}:${isProviderEnabled('google_maps_search')}:${isProviderConfigured('scrapingdog')}:${isProviderEnabled('scrapingdog')}`;
      const cacheKey = `biz:${providerStateKey}:${country}:${state}:${locationCity}:${searchQuery}:${cleanService}:${includeOsm}:${includeFoursquare}`;
      const cached = getCachedResult<any>(cacheKey);
      if (cached) {
        res.json({ ...cached, cached: true });
        return;
      }

      const providerMessages: Array<{
        provider: string;
        configured: boolean;
        enabled: boolean;
        optional?: boolean;
        error?: string;
      }> = [];
      let allLeads: BusinessLead[] = [];

      const [mapsResult, osmResult, fsqResult] = await Promise.all([
        searchScrapingdogMaps({
          query: searchQuery,
          country: String(country),
          state: String(state),
          city: cleanCity,
          locality: cleanLocality || undefined,
          category: cleanCategory,
          service: cleanService,
        }),
        includeOsm
          ? searchOpenStreetMapBusinesses({
              query: searchQuery,
              city: locationCity,
              state: String(state),
              country: String(country),
              category: cleanCategory,
              service: cleanService,
            })
          : Promise.resolve(null),
        includeFoursquare && isProviderConfigured('foursquare')
          ? searchFoursquarePlaces({
              query: searchQuery,
              city: locationCity,
              country: String(country),
              category: cleanCategory,
              service: cleanService,
            })
          : Promise.resolve(null),
      ]);

      providerMessages.push({
        provider: 'Google Maps Search',
        configured: mapsResult.configured,
        enabled: mapsResult.enabled,
        error: mapsResult.error,
      });
      allLeads = allLeads.concat(mapsResult.leads);

      if (osmResult) {
        providerMessages.push({
          provider: 'OpenStreetMap',
          configured: osmResult.configured,
          enabled: osmResult.enabled,
          error: osmResult.error,
        });
        allLeads = allLeads.concat(osmResult.leads);
      }

      if (fsqResult) {
        providerMessages.push({
          provider: 'Foursquare',
          configured: fsqResult.configured,
          enabled: fsqResult.enabled,
          optional: true,
          error: fsqResult.error,
        });
        allLeads = allLeads.concat(fsqResult.leads);
      }

      const deduped = deduplicateBusinessLeads(allLeads);
      const payload = {
        leads: deduped.results,
        duplicatesRemoved: deduped.duplicatesRemoved,
        flaggedCount: deduped.flaggedCount,
        providers: providerMessages,
        cached: false,
      };

      if (deduped.results.length > 0) {
        setCachedResult(cacheKey, payload);
      }
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Business discovery failed.',
      });
    }
  });

  // Streaming Multi-Page / Multi-Query Business Discovery (NDJSON)
  app.post('/api/discovery/businesses/stream', requireAuth, discoveryLimiter, async (req, res) => {
    let clientClosed = false;
    const streamAbort = new AbortController();
    req.on('close', () => {
      clientClosed = true;
      streamAbort.abort();
    });

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (data: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`${JSON.stringify(data)}\n`);
    };

    try {
      const {
        query = '',
        country = 'India',
        state = 'Rajasthan',
        city = 'Jaipur',
        area = '',
        locality = '',
        category = 'Restaurants',
        service = 'Social Media Management',
        includeOsm = true,
        includeFoursquare = true,
        targetLimit: rawTargetLimit = 25,
        multiQueryExpansion = false,
      } = req.body || {};

      const cleanCountry = String(country).trim().slice(0, 60) || 'India';
      const cleanState = String(state).trim().slice(0, 60);
      const cleanCity = String(city).trim().slice(0, 80) || 'Jaipur';
      const cleanCategory = String(category).trim().slice(0, 80) || 'Businesses';
      const cleanService = String(service).trim().slice(0, 100);
      const cleanLocality = String(locality || area).trim().slice(0, 80);
      const searchQuery = String(query).trim().slice(0, 120) || cleanCategory;
      const targetLimit = Math.min(200, Math.max(10, Number(rawTargetLimit) || 25));

      const queryPlans: Array<{ query: string; locality?: string }> = [
        { query: searchQuery, locality: cleanLocality || undefined },
      ];

      if (multiQueryExpansion || targetLimit > 25) {
        const extraVariants: Array<{ query: string; locality?: string }> = [];
        if (!cleanLocality && cleanCity.toLowerCase() === 'jaipur') {
          for (const loc of ['C-Scheme', 'Malviya Nagar', 'Vaishali Nagar', 'Mansarovar', 'MI Road']) {
            extraVariants.push({ query: searchQuery, locality: loc });
          }
        } else {
          if (cleanLocality) {
            extraVariants.push({ query: searchQuery, locality: undefined });
          }
          extraVariants.push({ query: `best ${searchQuery}`, locality: cleanLocality || undefined });
          extraVariants.push({ query: `popular ${searchQuery}`, locality: cleanLocality || undefined });
          extraVariants.push({ query: `${searchQuery} center`, locality: undefined });
        }
        const maxPlans = multiQueryExpansion ? 5 : Math.min(4, Math.ceil(targetLimit / 20));
        for (const v of extraVariants) {
          if (queryPlans.length >= maxPlans) break;
          const dup = queryPlans.some(
            (p) => p.query.toLowerCase() === v.query.toLowerCase() && (p.locality || '') === (v.locality || '')
          );
          if (!dup) queryPlans.push(v);
        }
      }

      const providerMap = new Map<
        string,
        { provider: string; configured: boolean; enabled: boolean; optional?: boolean; error?: string }
      >();
      const rawLeads: BusinessLead[] = [];
      const sourcesSet = new Set<string>();
      const stats = {
        queriesDone: 0,
        queriesTotal: queryPlans.length,
        pagesFetched: 0,
        requestsSent: 0,
        failedRequests: 0,
        rawFetched: 0,
        uniqueCollected: 0,
        duplicatesRemoved: 0,
        estCredits: 0,
        sourcesUsed: [] as string[],
      };

      const emitProgress = (message: string) => {
        const deduped = deduplicateBusinessLeads(rawLeads);
        const sliced = deduped.results.slice(0, targetLimit);
        stats.uniqueCollected = sliced.length;
        stats.duplicatesRemoved = deduped.duplicatesRemoved;
        stats.sourcesUsed = Array.from(sourcesSet);
        sendEvent({
          type: 'progress',
          message,
          leads: sliced,
          duplicatesRemoved: deduped.duplicatesRemoved,
          flaggedCount: deduped.flaggedCount,
          providers: Array.from(providerMap.values()),
          stats: { ...stats },
        });
        return sliced.length;
      };

      sendEvent({
        type: 'progress',
        message: `Starting discovery for "${searchQuery}" in ${cleanLocality ? `${cleanLocality}, ` : ''}${cleanCity}...`,
        leads: [],
        duplicatesRemoved: 0,
        flaggedCount: 0,
        providers: [],
        stats: { ...stats },
      });

      for (let qIdx = 0; qIdx < queryPlans.length; qIdx++) {
        if (clientClosed) break;
        const plan = queryPlans[qIdx];
        const planLocation = plan.locality ? `${plan.locality}, ${cleanCity}` : cleanCity;
        let nextPageToken: string | undefined;
        let pageNum = 0;

        while (pageNum < 3 && !clientClosed) {
          const offset = pageNum * 20;
          stats.requestsSent += 1;
          sendEvent({
            type: 'progress',
            message: `Maps "${plan.query}"${plan.locality ? ` (${plan.locality})` : ''} offset ${offset}: requesting...`,
            stats: { ...stats },
          });

          const mapsResult = await searchScrapingdogMaps({
            query: plan.query,
            country: cleanCountry,
            state: cleanState,
            city: cleanCity,
            locality: plan.locality,
            category: cleanCategory,
            service: cleanService,
            pageToken: nextPageToken,
            page: pageNum > 0 ? pageNum + 1 : undefined,
            signal: streamAbort.signal,
          });

          providerMap.set('Google Maps Search', {
            provider: 'Google Maps Search',
            configured: mapsResult.configured,
            enabled: mapsResult.enabled,
            error: mapsResult.error,
          });

          stats.pagesFetched += 1;
          stats.estCredits += mapsResult.creditsUsed ?? 0;
          if (mapsResult.error && mapsResult.leads.length === 0) {
            stats.failedRequests += 1;
          } else if (mapsResult.leads.length > 0) {
            sourcesSet.add('Google Maps Search');
          }
          stats.rawFetched += mapsResult.leads.length;
          rawLeads.push(...mapsResult.leads);

          const uniqueNow = emitProgress(
            `Maps "${plan.query}"${plan.locality ? ` (${plan.locality})` : ''} offset ${offset}: +${mapsResult.leads.length} leads`
          );

          nextPageToken = mapsResult.nextPageToken;
          pageNum += 1;

          if (uniqueNow >= targetLimit) break;
          if (!nextPageToken) break;
          await new Promise((r) => setTimeout(r, 1500));
        }

        if (clientClosed) break;

        if (includeOsm && qIdx < 2) {
          stats.requestsSent += 1;
          const osmRes = await searchOpenStreetMapBusinesses({
            query: plan.query,
            city: planLocation,
            state: cleanState,
            country: cleanCountry,
            category: cleanCategory,
            service: cleanService,
          });
          providerMap.set('OpenStreetMap', {
            provider: 'OpenStreetMap',
            configured: osmRes.configured,
            enabled: osmRes.enabled,
            error: osmRes.error,
          });
          stats.pagesFetched += 1;
          if (osmRes.error && osmRes.leads.length === 0) {
            stats.failedRequests += 1;
          } else if (osmRes.leads.length > 0) {
            sourcesSet.add('OpenStreetMap');
          }
          stats.rawFetched += osmRes.leads.length;
          rawLeads.push(...osmRes.leads);
          emitProgress(`OpenStreetMap "${planLocation}": +${osmRes.leads.length} leads`);
        }

        if (includeFoursquare && isProviderConfigured('foursquare') && qIdx === 0 && !clientClosed) {
          stats.requestsSent += 1;
          const fsqRes = await searchFoursquarePlaces({
            query: plan.query,
            city: planLocation,
            country: cleanCountry,
            category: cleanCategory,
            service: cleanService,
          });
          providerMap.set('Foursquare', {
            provider: 'Foursquare',
            configured: fsqRes.configured,
            enabled: fsqRes.enabled,
            optional: true,
            error: fsqRes.error,
          });
          stats.pagesFetched += 1;
          if (fsqRes.error && fsqRes.leads.length === 0) {
            stats.failedRequests += 1;
          } else if (fsqRes.leads.length > 0) {
            sourcesSet.add('Foursquare Places');
          }
          stats.rawFetched += fsqRes.leads.length;
          rawLeads.push(...fsqRes.leads);
          emitProgress(`Foursquare "${planLocation}": +${fsqRes.leads.length} leads`);
        }

        stats.queriesDone = qIdx + 1;
        const uniqueAfterQuery = emitProgress(
          `Completed query ${stats.queriesDone}/${stats.queriesTotal}`
        );
        if (uniqueAfterQuery >= targetLimit) break;
      }

      if (!clientClosed) {
        const finalDeduped = deduplicateBusinessLeads(rawLeads);
        const finalLeads = finalDeduped.results.slice(0, targetLimit);
        stats.uniqueCollected = finalLeads.length;
        stats.duplicatesRemoved = finalDeduped.duplicatesRemoved;
        stats.sourcesUsed = Array.from(sourcesSet);
        sendEvent({
          type: 'done',
          leads: finalLeads,
          duplicatesRemoved: finalDeduped.duplicatesRemoved,
          flaggedCount: finalDeduped.flaggedCount,
          providers: Array.from(providerMap.values()),
          stats: { ...stats },
        });
      }
      if (!res.writableEnded) res.end();
    } catch (err) {
      sendEvent({
        type: 'error',
        error: err instanceof Error ? err.message : 'Streaming business discovery failed.',
      });
      if (!res.writableEnded) res.end();
    }
  });

  // Selective Places enrichment (conserves API credits by running on user-selected leads only)
  app.post('/api/discovery/places-enrich', requireAuth, discoveryLimiter, async (req, res) => {
    try {
      const { leadId, providerId, dataId, businessName, city, country } = req.body || {};
      if (!businessName) {
        res.status(400).json({ error: 'Business name is required for Places enrichment.' });
        return;
      }
      const result = await enrichPlaceWithGoogleMapsPlaces({
        leadId: leadId ? String(leadId) : undefined,
        providerId: providerId ? String(providerId) : undefined,
        dataId: dataId ? String(dataId) : undefined,
        businessName: String(businessName).slice(0, 180),
        city: city ? String(city).slice(0, 80) : undefined,
        country: country ? String(country).slice(0, 80) : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Places enrichment failed.',
      });
    }
  });

  // On-demand Google listing photos (up to 10 photos per place)
  app.post('/api/discovery/place-photos', requireAuth, discoveryLimiter, async (req, res) => {
    try {
      const { providerId, dataId, businessName } = req.body || {};
      if (!providerId && !dataId) {
        res.status(400).json({ error: 'providerId or dataId is required.' });
        return;
      }
      const result = await fetchGooglePlacePhotosOnDemand({
        providerId: providerId ? String(providerId).slice(0, 140) : undefined,
        dataId: dataId ? String(dataId).slice(0, 160) : undefined,
        businessName: businessName ? String(businessName).slice(0, 180) : undefined,
        limit: 10,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Google place photos lookup failed.',
      });
    }
  });

  // Safe Google Places Photo proxy (keeps API key strictly server-side)
  const PLACE_PHOTO_NAME_RE = /^places\/[A-Za-z0-9_-]{3,160}\/photos\/[A-Za-z0-9_-]{3,240}$/;
  const photoProxyLimiter = createRateLimiter('place-photo', 600, 60 * 1000);
  app.get('/api/discovery/place-photo', photoProxyLimiter, async (req, res) => {
    try {
      const name = String(req.query?.name || '').trim();
      if (!PLACE_PHOTO_NAME_RE.test(name)) {
        res.status(400).json({ error: 'Invalid place photo identifier.' });
        return;
      }
      const rawWidth = Number(req.query?.maxWidthPx || 800);
      const maxWidthPx = Number.isFinite(rawWidth)
        ? Math.min(1200, Math.max(100, Math.floor(rawWidth)))
        : 800;

      const cacheKey = `place_photo:${name}:${maxWidthPx}`;
      const cached = getCachedResult<{ photoUri: string }>(cacheKey);
      if (cached?.photoUri) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.redirect(302, cached.photoUri);
        return;
      }

      if (!isProviderEnabled('google_maps_places') && !isProviderEnabled('google_maps_search')) {
        res.status(503).json({ error: 'Google Places photo provider is disabled.' });
        return;
      }

      const { key: rawKey, resolvedFrom } = getEffectiveProviderKey('google_maps_places', [
        'google_maps_search',
        'scrapingdog',
      ]);
      const cred = rawKey ? parseCredentialFormat(rawKey) : null;
      if (!cred || cred.mode !== 'google_official' || !cred.apiKey) {
        res.status(404).json({ error: 'Google Places photo provider is not configured.' });
        return;
      }
      if (!canConsumeQuota(resolvedFrom)) {
        res.status(429).json({ error: 'Daily quota cap reached for place photos.' });
        return;
      }

      const mediaRes = await fetch(
        `https://places.googleapis.com/v1/${name}/media?maxWidthPx=${maxWidthPx}&skipHttpRedirect=true`,
        {
          headers: {
            'X-Goog-Api-Key': cred.apiKey,
          },
          signal: AbortSignal.timeout(10000),
        }
      );

      if (!mediaRes.ok) {
        recordProviderUsage(resolvedFrom, false, 0, `Places photo HTTP ${mediaRes.status}`, {
          endpoint: 'places/media',
        });
        res.status(mediaRes.status === 404 ? 404 : 502).json({ error: 'Could not load place photo.' });
        return;
      }

      const payload = (await mediaRes.json()) as { photoUri?: string };
      const photoUri = typeof payload.photoUri === 'string' ? payload.photoUri.trim() : '';
      let allowedHost = false;
      if (photoUri && isSafePublicUrl(photoUri)) {
        const host = new URL(photoUri).hostname.toLowerCase();
        allowedHost =
          host === 'maps.googleapis.com' ||
          host.endsWith('.googleusercontent.com') ||
          host === 'googleusercontent.com' ||
          host.endsWith('.ggpht.com') ||
          host.endsWith('.gstatic.com');
      }

      if (!allowedHost) {
        res.status(502).json({ error: 'Unexpected photo host returned by upstream provider.' });
        return;
      }

      recordProviderUsage(resolvedFrom, true, 1, undefined, { endpoint: 'places/media' });
      setCachedResult(cacheKey, { photoUri }, 24 * 60 * 60 * 1000);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.redirect(302, photoUri);
    } catch {
      res.status(500).json({ error: 'Place photo lookup failed.' });
    }
  });

  // =========================================================================
  // 2. PRESERVED HIRING OPPORTUNITY DETECTION ENGINE
  // =========================================================================
  app.post('/api/discovery/opportunities', requireAuth, discoveryLimiter, async (req, res) => {
    try {
      const {
        keywords = 'Looking for a freelance video editor',
        location = 'Jaipur, India',
        country = 'India',
        classifyWithAi = true,
      } = req.body || {};

      const cleanKeywords = String(keywords).trim().slice(0, 140);
      if (!cleanKeywords) {
        res.status(400).json({ error: 'Search keywords are required.' });
        return;
      }
      const cleanLocation = String(location).trim().slice(0, 100);
      const cleanCountry = String(country).trim().slice(0, 60) || 'India';
      const cleanCity =
        cleanLocation
          .replace(new RegExp(`,?\\s*${cleanCountry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '')
          .split(',')[0]
          .trim() || cleanLocation;
      const jobKeywords =
        cleanKeywords
          .replace(/^(looking for( an?| the)?|need( an?| the)?|hiring( an?| the)?|wanted:?)\s+/i, '')
          .trim() || cleanKeywords;
      const hasHiringTerm = /\b(hiring|looking for|need|wanted|freelance|freelancer|contract|job|jobs|intern)\b/i.test(
        cleanKeywords
      );
      const googleSearchQuery = hasHiringTerm
        ? `${cleanKeywords} ${cleanCity}`.trim()
        : `${cleanKeywords} ${cleanCity} (hiring OR "looking for" OR freelance OR wanted OR jobs)`.trim();

      const sdState = `${isProviderConfigured('scrapingdog')}:${isProviderEnabled('scrapingdog')}:${isProviderConfigured('google_jobs')}:${isProviderConfigured('linkedin_jobs')}`;
      const cacheKey = `opp_v2:${sdState}:${cleanCountry}:${cleanLocation}:${cleanKeywords}:${classifyWithAi}`;
      const cached = getCachedResult<any>(cacheKey);
      if (cached) {
        res.json({ ...cached, cached: true });
        return;
      }

      const providerMessages: Array<{
        provider: string;
        configured: boolean;
        enabled: boolean;
        optional?: boolean;
        error?: string;
      }> = [];
      let opportunities: HiringOpportunity[] = [];
      const rawPostsForAi: Array<{
        title: string;
        snippet: string;
        link: string;
        sourceName: string;
        photoUrl?: string;
      }> = [];
      const seenRawUrls = new Set<string>();
      const pushRawPost = (post: {
        title: string;
        snippet: string;
        link: string;
        sourceName: string;
        photoUrl?: string;
      }) => {
        const normLink = post.link.trim().toLowerCase();
        if (!post.title || !normLink || seenRawUrls.has(normLink)) return;
        seenRawUrls.add(normLink);
        rawPostsForAi.push(post);
      };

      const [jobsRes, linkedinRes, initialSearchRes, braveRes] = await Promise.all([
        searchScrapingdogJobs({
          query: jobKeywords,
          country: cleanCountry,
          location: cleanCity,
        }),
        searchLinkedInJobs({
          query: jobKeywords,
          country: cleanCountry,
          location: cleanCity,
        }),
        searchScrapingdogGoogle({
          query: googleSearchQuery,
          country: cleanCountry,
        }),
        isProviderConfigured('brave') && isProviderEnabled('brave')
          ? searchBraveWeb(`${cleanKeywords} ${cleanCity} freelance OR hiring`)
          : Promise.resolve(null),
      ]);

      let searchRes = initialSearchRes;
      if (
        searchRes.configured &&
        searchRes.enabled &&
        !searchRes.error &&
        searchRes.results.length < 2
      ) {
        const broader = await searchScrapingdogGoogle({
          query: `${jobKeywords} ${cleanCity} hiring OR freelance`.trim(),
          country: cleanCountry,
        });
        if (!broader.error && broader.results.length > searchRes.results.length) {
          searchRes = broader;
        }
      }

      const now = new Date().toISOString();
      const linkedinOps: HiringOpportunity[] = linkedinRes.jobs.slice(0, 8).map((j) => ({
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
        confidenceScore: 78,
        isDemo: false,
        discoveredAt: now,
      }));

      providerMessages.push({
        provider: 'Google Jobs',
        configured: jobsRes.configured,
        enabled: jobsRes.enabled,
        error: jobsRes.error,
      });
      for (const job of jobsRes.opportunities.slice(0, 6)) {
        pushRawPost({
          title: job.title,
          snippet: `${job.companyName ? `Company: ${job.companyName}. ` : ''}${job.location ? `Location: ${job.location}. ` : ''}${job.budget ? `Budget: ${job.budget}. ` : ''}${job.originalText}`,
          link: job.sourceUrl,
          sourceName: job.sourceName,
          photoUrl: job.photoUrl,
        });
      }

      providerMessages.push({
        provider: 'LinkedIn Jobs',
        configured: linkedinRes.configured,
        enabled: linkedinRes.enabled,
        error: linkedinRes.error,
      });
      for (const job of linkedinOps.slice(0, 6)) {
        pushRawPost({
          title: job.title,
          snippet: `${job.companyName ? `Company: ${job.companyName}. ` : ''}${job.location ? `Location: ${job.location}. ` : ''}${job.budget ? `Budget: ${job.budget}. ` : ''}${job.originalText}`,
          link: job.sourceUrl,
          sourceName: job.sourceName,
          photoUrl: job.photoUrl,
        });
      }

      providerMessages.push({
        provider: 'Scrapingdog Google Search',
        configured: searchRes.configured,
        enabled: searchRes.enabled,
        error: searchRes.error,
      });
      for (const r of searchRes.results.slice(0, 8)) {
        if (r.title && r.link) {
          pushRawPost({
            title: r.title,
            snippet: r.snippet || r.title,
            link: r.link,
            sourceName: r.displayed_link || 'Google Search',
          });
        }
      }

      if (braveRes) {
        providerMessages.push({
          provider: 'Brave Search',
          configured: braveRes.configured,
          enabled: braveRes.enabled ?? true,
          optional: true,
          error: braveRes.error,
        });
        for (const r of braveRes.results.slice(0, 5)) {
          pushRawPost({
            title: r.title,
            snippet: r.description || r.title,
            link: r.url,
            sourceName: 'Brave Search',
          });
        }
      }

      const buildFallbackOpportunities = (): HiringOpportunity[] => {
        const mapped = [...jobsRes.opportunities, ...linkedinOps];
        const existingUrls = new Set(mapped.map((m) => m.sourceUrl.toLowerCase()));
        let idx = 0;
        for (const raw of rawPostsForAi) {
          if (!raw.link || existingUrls.has(raw.link.toLowerCase())) continue;
          existingUrls.add(raw.link.toLowerCase());
          const text = `${raw.title} ${raw.snippet}`.toLowerCase();
          const aiClassification: HiringOpportunity['aiClassification'] =
            /\bintern(ship)?\b/.test(text)
              ? 'Internship'
              : /\bpart[- ]?time\b/.test(text)
              ? 'Part-Time Job'
              : /\bagency\b/.test(text)
              ? 'Agency Requirement'
              : /\bfreelance|gig|project\b/.test(text)
              ? 'Freelance Project'
              : /\bcontract|consultant\b/.test(text)
              ? 'Contract Work'
              : 'Full-Time Job';
          const workMode = /\bremote\b/.test(text)
            ? 'Remote'
            : /\bhybrid\b/.test(text)
            ? 'Hybrid'
            : undefined;
          mapped.push({
            id: `opp_fb_${idx++}_${Date.now()}`,
            title: raw.title,
            originalText: raw.snippet,
            requiredService: cleanKeywords,
            skillsRequired: [],
            workMode,
            sourceName: raw.sourceName,
            sourceUrl: raw.link,
            ...(raw.photoUrl ? { photoUrl: raw.photoUrl } : {}),
            aiClassification,
            confidenceScore: 55,
            isDemo: false,
            discoveredAt: now,
          });
        }
        return mapped;
      };

      if (rawPostsForAi.length > 0 && classifyWithAi && isProviderConfigured('gemini') && isProviderEnabled('gemini')) {
        try {
          const classified = await classifyHiringPosts(rawPostsForAi.slice(0, 12));
          opportunities = rawPostsForAi.slice(0, 12).map((raw, i) => {
            const c = classified[i];
            return {
              id: `opp_${i}_${Date.now()}`,
              title: c?.title || raw.title,
              originalText: raw.snippet,
              companyName: c?.companyName || undefined,
              requiredService: c?.requiredService || cleanKeywords,
              skillsRequired: Array.isArray(c?.skillsRequired) ? c.skillsRequired.slice(0, 10) : [],
              budget: c?.budget || undefined,
              location: c?.location || undefined,
              workMode: c?.workMode || undefined,
              deadline: c?.deadline || undefined,
              sourceName: raw.sourceName,
              sourceUrl: raw.link,
              ...(raw.photoUrl ? { photoUrl: raw.photoUrl } : {}),
              aiClassification: c?.aiClassification || 'Freelance Project',
              confidenceScore: Math.min(100, Math.max(0, Number(c?.confidenceScore) || 70)),
              isDemo: false,
              discoveredAt: now,
            };
          });
        } catch {
          opportunities = buildFallbackOpportunities();
        }
      } else {
        opportunities = buildFallbackOpportunities();
      }

      const rankClass = (cls: HiringOpportunity['aiClassification']): number => {
        if (cls === 'Freelance Project') return 0;
        if (cls === 'Contract Work') return 1;
        if (cls === 'Agency Requirement') return 2;
        if (cls === 'Full-Time Job') return 3;
        if (cls === 'Part-Time Job') return 4;
        if (cls === 'Internship') return 5;
        return 6; // Irrelevant Content last
      };
      const deduped = deduplicateOpportunities(opportunities).sort(
        (a, b) => rankClass(a.aiClassification) - rankClass(b.aiClassification)
      );
      const payload = {
        opportunities: deduped,
        providers: providerMessages,
        cached: false,
      };
      if (deduped.length > 0) {
        setCachedResult(cacheKey, payload);
      }
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Opportunity discovery failed.',
      });
    }
  });

  // =========================================================================
  // 3. UNIFIED JOB & PROJECT DISCOVERY (Google Jobs + LinkedIn Jobs)
  // =========================================================================
  app.post('/api/discovery/jobs', requireAuth, discoveryLimiter, async (req, res) => {
    try {
      const {
        query = 'Web Development',
        category = '',
        country = 'India',
        location = 'Jaipur, India',
        includeGoogleJobs = true,
        includeLinkedInJobs = true,
        page = 1,
      } = req.body || {};

      const cleanQuery = String(query || category).trim().slice(0, 140);
      if (!cleanQuery) {
        res.status(400).json({ error: 'Job title, skill, or category is required.' });
        return;
      }
      const cleanLocation = String(location).trim().slice(0, 100);
      const cleanCountry = String(country).trim().slice(0, 60) || 'India';
      const stateKey = `${isProviderConfigured('google_jobs')}:${isProviderConfigured('linkedin_jobs')}:${isProviderConfigured('scrapingdog')}`;
      const cacheKey = `jobs_unified:${stateKey}:${cleanCountry}:${cleanLocation}:${cleanQuery}:${includeGoogleJobs}:${includeLinkedInJobs}:${page}`;
      const cached = getCachedResult<any>(cacheKey);
      if (cached) {
        res.json({ ...cached, cached: true });
        return;
      }

      const [googleRes, linkedinRes] = await Promise.all([
        includeGoogleJobs
          ? searchGoogleJobsUnified({
              query: cleanQuery,
              country: cleanCountry,
              location: cleanLocation,
              category: category ? String(category) : undefined,
            })
          : Promise.resolve(null),
        includeLinkedInJobs
          ? searchLinkedInJobs({
              query: cleanQuery,
              country: cleanCountry,
              location: cleanLocation,
              category: category ? String(category) : undefined,
              page: Number(page) || 1,
            })
          : Promise.resolve(null),
      ]);

      const providers: Array<{ provider: string; configured: boolean; enabled: boolean; error?: string }> = [];
      let allJobs: JobListing[] = [];

      if (googleRes) {
        providers.push({
          provider: 'Google Jobs',
          configured: googleRes.configured,
          enabled: googleRes.enabled,
          error: googleRes.error,
        });
        allJobs = allJobs.concat(googleRes.jobs);
      }

      if (linkedinRes) {
        providers.push({
          provider: 'LinkedIn Jobs',
          configured: linkedinRes.configured,
          enabled: linkedinRes.enabled,
          error: linkedinRes.error,
        });
        allJobs = allJobs.concat(linkedinRes.jobs);
      }

      const deduped = deduplicateJobListings(allJobs);
      const payload = {
        jobs: deduped.results,
        duplicatesRemoved: deduped.duplicatesRemoved,
        flaggedCount: deduped.flaggedCount,
        providers,
        cached: false,
      };
      if (deduped.results.length > 0) {
        setCachedResult(cacheKey, payload);
      }
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unified job discovery failed.',
      });
    }
  });

  // =========================================================================
  // 4. SCHOLARSHIP DISCOVERY (Strictly reuses Scrapingdog Google Search Scraper)
  // =========================================================================
  app.post('/api/discovery/scholarships', requireAuth, discoveryLimiter, async (req, res) => {
    try {
      const {
        naturalQuery = '',
        query = '',
        country = 'India',
        state = 'All',
        category = '',
        educationLevel = '',
        degree = '',
        fundingType = '',
        verifyOfficialPages = true,
        studentProfile = null,
      } = req.body || {};

      const cleanNatural = String(naturalQuery).trim().slice(0, 300);
      const cleanKeyword = String(query).trim().slice(0, 160);
      const cleanCategory = String(category).trim().slice(0, 80);
      const cleanEdu = String(educationLevel).trim().slice(0, 80);
      const cleanDegree = String(degree).trim().slice(0, 80);
      const cleanFunding = String(fundingType).trim().slice(0, 80);

      let parsedNlq: Awaited<ReturnType<typeof parseScholarshipNaturalLanguageQuery>> | null = null;
      let effectiveQuery = cleanKeyword;
      let effectiveCountry = String(country).trim().slice(0, 60) || 'India';
      let effectiveState = String(state).trim().slice(0, 60) || 'All';
      let effectiveCategory = cleanCategory;
      let effectiveEdu = cleanEdu;
      let effectiveFunding = cleanFunding;

      if (cleanNatural) {
        parsedNlq = await parseScholarshipNaturalLanguageQuery(cleanNatural, studentProfile);
        effectiveQuery = parsedNlq.targetedQuery || cleanNatural.slice(0, 160);
        if (cleanKeyword && !effectiveQuery.toLowerCase().includes(cleanKeyword.toLowerCase())) {
          effectiveQuery = `${effectiveQuery} ${cleanKeyword}`.trim().slice(0, 180);
        }
        if (
          parsedNlq.country &&
          parsedNlq.country !== 'All' &&
          (effectiveCountry === 'India' || cleanNatural.toLowerCase().includes(parsedNlq.country.toLowerCase()))
        ) {
          effectiveCountry = parsedNlq.country;
        }
        if (parsedNlq.state && parsedNlq.state !== 'All' && (!effectiveState || effectiveState === 'All')) {
          effectiveState = parsedNlq.state;
        }
        if (!effectiveCategory && parsedNlq.category && parsedNlq.category !== 'All') {
          effectiveCategory = parsedNlq.category;
        }
        if (!effectiveEdu && parsedNlq.educationLevel && parsedNlq.educationLevel !== 'All') {
          effectiveEdu = parsedNlq.educationLevel;
        }
        if (!effectiveFunding && parsedNlq.fundingType && parsedNlq.fundingType !== 'All') {
          effectiveFunding = parsedNlq.fundingType;
        }
      }

      if (!effectiveQuery) {
        const parts = [effectiveCategory, effectiveEdu, cleanDegree, effectiveFunding, 'scholarships'].filter(
          (v) => Boolean(v && !/^(all|all categories|all levels|any)$/i.test(v))
        );
        effectiveQuery = parts.join(' ').trim() || 'government merit scholarships';
      }

      const sdState = `${isProviderConfigured('scrapingdog')}:${isProviderEnabled('scrapingdog')}:${isProviderConfigured('brave')}:${isProviderEnabled('brave')}`;
      const cacheKey = `sch_v2:${sdState}:${effectiveCountry}:${effectiveState}:${effectiveCategory}:${effectiveEdu}:${cleanDegree}:${effectiveFunding}:${effectiveQuery}:${verifyOfficialPages}`;
      const cached = getCachedResult<any>(cacheKey);
      if (cached) {
        res.json({ ...cached, parsedNlq, cached: true });
        return;
      }

      const discovery = await discoverScholarshipsViaGoogleSearch({
        query: effectiveQuery,
        country: effectiveCountry,
        state: effectiveState,
        category: effectiveCategory || undefined,
        educationLevel: effectiveEdu || undefined,
        degree: cleanDegree || undefined,
        fundingType: effectiveFunding || undefined,
      });

      const providers = discovery.providers;

      if (discovery.candidates.length === 0) {
        res.json({
          scholarships: [],
          parsedNlq,
          providers,
          cached: false,
        });
        return;
      }

      const geminiReady = isProviderConfigured('gemini') && isProviderEnabled('gemini');
      const now = new Date().toISOString();

      // Selectively verify top official candidates by reading the real source page (bounded to keep search fast)
      const scholarships: ScholarshipRecord[] = await Promise.all(
        discovery.candidates.map(async (cand, idx) => {
          const fallback = buildFallbackScholarshipFromSignal(
            cand,
            {
              country: effectiveCountry,
              state: effectiveState !== 'All' ? effectiveState : undefined,
              category: (cleanCategory as ScholarshipRecord['category']) || undefined,
              educationLevel: effectiveEdu || undefined,
            },
            idx
          );

          const shouldFetchOfficial =
            verifyOfficialPages &&
            idx < 3 &&
            cand.sourceType !== 'Secondary Source' &&
            cand.sourceType !== 'Unverified Source';

          if (!shouldFetchOfficial) {
            return fallback;
          }

          const page = await fetchOfficialScholarshipPageText(cand.link, 7000);
          if (!page.ok || !page.text || !geminiReady) {
            return fallback;
          }

          try {
            const extracted = await Promise.race([
              extractScholarshipFromPageText({
                url: cand.link,
                pageTitle: page.title || cand.title,
                pageText: page.text,
                sourceType: cand.sourceType,
                countryHint: effectiveCountry,
                stateHint: effectiveState,
              }),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 13000)),
            ]);
            if (!extracted) {
              return fallback;
            }
            const pickStr = (val: unknown, fb: string): string =>
              typeof val === 'string' && val.trim() && val.trim() !== 'Not specified' ? val.trim() : fb;
            const pickArr = (val: unknown, fb: string[]): string[] =>
              Array.isArray(val) && val.filter((x) => typeof x === 'string' && x.trim()).length > 0
                ? val.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                : fb;

            return {
              ...fallback,
              title: pickStr(extracted.title, fallback.title),
              provider: pickStr(extracted.provider, fallback.provider),
              description: pickStr(extracted.description, fallback.description),
              category: (cleanCategory as ScholarshipRecord['category']) || extracted.category || fallback.category,
              country: pickStr(extracted.country, fallback.country),
              state: pickStr(extracted.state, fallback.state || 'Not specified'),
              eligibleLocations: pickArr(extracted.eligibleLocations, fallback.eligibleLocations),
              educationLevels: pickArr(extracted.educationLevels, fallback.educationLevels),
              degrees: pickArr(extracted.degrees, fallback.degrees),
              courses: pickArr(extracted.courses, fallback.courses),
              subjects: pickArr(extracted.subjects, fallback.subjects),
              academicRequirements: pickStr(extracted.academicRequirements, fallback.academicRequirements),
              financialRequirements: pickStr(extracted.financialRequirements, fallback.financialRequirements),
              otherEligibilityCriteria: pickStr(extracted.otherEligibilityCriteria, fallback.otherEligibilityCriteria),
              amount: pickStr(extracted.amount, fallback.amount),
              currency: pickStr(extracted.currency, fallback.currency),
              fundingType: extracted.fundingType || fallback.fundingType,
              benefits: pickArr(extracted.benefits, fallback.benefits),
              startDate: pickStr(extracted.startDate, fallback.startDate || 'Not specified'),
              deadline: pickStr(extracted.deadline, fallback.deadline),
              requiredDocuments: pickArr(extracted.requiredDocuments, fallback.requiredDocuments),
              applicationInstructions: pickStr(extracted.applicationInstructions, fallback.applicationInstructions),
              status: extracted.status || fallback.status,
              verifiedFacts: pickArr(extracted.verifiedFacts, fallback.verifiedFacts || []),
              id: fallback.id,
              officialApplicationUrl: cand.link,
              sourceUrl: cand.link,
              sourceType: cand.sourceType,
              sourceVerificationStatus:
                cand.sourceType === 'Official Government Portal' ||
                cand.sourceType === 'Official University Source' ||
                cand.sourceType === 'Official Scholarship Provider'
                  ? 'Verified'
                  : 'Pending Review',
              lastVerifiedAt: now,
              aiMatchReason: parsedNlq?.intentExplanation || undefined,
              isDemo: false,
            };
          } catch {
            return fallback;
          }
        })
      );

      const payload = {
        scholarships,
        parsedNlq,
        providers,
        cached: false,
      };
      if (scholarships.length > 0) {
        setCachedResult(cacheKey, payload);
      }
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Scholarship discovery failed.',
      });
    }
  });

  // On-demand single official source verification
  app.post('/api/scholarships/verify-source', requireAuth, discoveryLimiter, async (req, res) => {
    try {
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl || !isSafePublicUrl(rawUrl)) {
        res.status(400).json({ error: 'A valid public https/http official scholarship URL is required.' });
        return;
      }
      const cls = classifyScholarshipSource(rawUrl);
      const page = await fetchOfficialScholarshipPageText(rawUrl);
      if (!page.ok || !page.text) {
        res.json({
          ok: false,
          sourceType: cls.sourceType,
          verificationStatus: 'Unverified',
          error: page.error || 'Could not read page content.',
        });
        return;
      }

      let extracted: Partial<ScholarshipRecord> = {};
      if (isProviderConfigured('gemini') && isProviderEnabled('gemini')) {
        extracted = await extractScholarshipFromPageText({
          url: rawUrl,
          pageTitle: page.title || 'Scholarship Portal',
          pageText: page.text,
          sourceType: cls.sourceType,
        });
      }

      res.json({
        ok: true,
        sourceType: cls.sourceType,
        verificationStatus:
          cls.sourceType === 'Official Government Portal' ||
          cls.sourceType === 'Official University Source' ||
          cls.sourceType === 'Official Scholarship Provider'
            ? 'Verified'
            : 'Pending Review',
        extracted,
        lastVerifiedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Source verification failed.',
      });
    }
  });

  // Educational Institution Directory lookup (uses Google Maps Search ONLY for institutions, never as scholarship listings)
  app.post('/api/discovery/institutions', requireAuth, discoveryLimiter, async (req, res) => {
    try {
      const { query = 'Universities and Colleges', city = 'Jaipur', state = 'Rajasthan', country = 'India' } =
        req.body || {};
      const mapsRes = await searchScrapingdogMaps({
        query: String(query).slice(0, 100),
        country: String(country),
        city: String(city),
        state: String(state),
        category: 'Schools and colleges',
        service: 'Education Institution Lookup',
      });
      const institutions: EducationInstitution[] = mapsRes.leads.map((l, idx) => ({
        id: sanitizeLeadId('edu_inst', l.providerId, idx),
        name: l.businessName,
        category: l.category,
        address: l.address,
        city: l.city || String(city),
        country: l.country || String(country),
        website: l.website,
        source: l.source,
        sourceUrl: l.sourceUrl,
        ...(l.photoUrl ? { photoUrl: l.photoUrl } : {}),
        rating: l.rating,
      }));
      res.json({
        institutions,
        configured: mapsRes.configured,
        error: mapsRes.error,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Institution lookup failed.',
      });
    }
  });

  // Email enrichment: Hunter.io with automatic public website contact fallback
  app.post('/api/discovery/enrich-email', requireAuth, discoveryLimiter, async (req, res) => {
    try {
      const domain = extractDomain(String(req.body?.website || req.body?.domain || ''));
      if (!domain) {
        res.status(400).json({ error: 'A valid business website or domain is required.' });
        return;
      }
      const hunterRes = await verifyDomainWithHunter(domain);
      if (hunterRes.emails.length > 0 && !hunterRes.error) {
        res.json({ ...hunterRes, source: 'hunter' });
        return;
      }
      const scrapedEmails = await extractDomainEmailsFromWebsite(domain);
      if (scrapedEmails.length > 0) {
        res.json({
          configured: true,
          emails: scrapedEmails,
          source: 'website_scan',
          ...(hunterRes.error ? { hunterWarning: hunterRes.error } : {}),
        });
        return;
      }
      res.json(hunterRes);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Email enrichment failed.' });
    }
  });

  // =========================================================================
  // 5. AI OPPORTUNITY ENGINE ENDPOINTS
  // =========================================================================
  app.post('/api/ai/analyze-business', requireAuth, aiLimiter, async (req, res) => {
    try {
      const { lead, service = 'Digital & Creative Services' } = req.body || {};
      if (!lead || !lead.businessName) {
        res.status(400).json({ error: 'Business lead payload is required.' });
        return;
      }
      const analysis = await analyzeBusinessWithGemini(lead, String(service).slice(0, 120));
      res.json({ analysis });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'AI business analysis failed.',
      });
    }
  });

  app.post('/api/ai/generate-pitch', requireAuth, aiLimiter, async (req, res) => {
    try {
      const {
        targetName,
        targetContext,
        service,
        skills = [],
        portfolioLink = '',
        channel = 'Email',
        tone = 'Professional',
      } = req.body || {};

      if (!targetName || !service) {
        res.status(400).json({ error: 'Target name and freelancer service are required.' });
        return;
      }

      const draft = await generatePitchWithGemini({
        targetName: String(targetName).slice(0, 200),
        targetContext: String(targetContext || '').slice(0, 2000),
        service: String(service).slice(0, 120),
        skills: Array.isArray(skills) ? skills.map(String).slice(0, 15) : [],
        portfolioLink: String(portfolioLink).slice(0, 400),
        channel,
        tone,
      });
      res.json(draft);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Pitch generation failed.',
      });
    }
  });

  app.post('/api/ai/scholarship-eligibility', requireAuth, aiLimiter, async (req, res) => {
    try {
      const { studentProfile, scholarship } = req.body || {};
      if (!scholarship || !scholarship.title) {
        res.status(400).json({ error: 'Scholarship record is required for eligibility evaluation.' });
        return;
      }
      const result = await evaluateScholarshipEligibility(studentProfile || {}, scholarship);
      res.json({ result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Eligibility check failed.',
      });
    }
  });

  app.post('/api/ai/match-job', requireAuth, aiLimiter, async (req, res) => {
    try {
      const { profile, job } = req.body || {};
      if (!job || !job.title) {
        res.status(400).json({ error: 'Job listing is required.' });
        return;
      }
      const match = await matchJobToFreelancer(profile || {}, job);
      res.json({ match });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Job match analysis failed.',
      });
    }
  });

  app.post('/api/ai/job-application-draft', requireAuth, aiLimiter, async (req, res) => {
    try {
      const { profile, job, format = 'Cover Letter' } = req.body || {};
      if (!job || !job.title) {
        res.status(400).json({ error: 'Job listing is required.' });
        return;
      }
      const draft = await generateJobApplicationDraft(profile || {}, job, format);
      res.json(draft);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Job draft generation failed.',
      });
    }
  });

  // =========================================================================
  // 6. ADMIN PROVIDER MANAGEMENT, BUDGET CONTROLS & FAILED LOGS
  // =========================================================================
  app.get('/api/admin/session', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    res.json({
      authorized: true,
      email: req.user?.email || null,
      uid: req.user?.uid || null,
    });
  });

  app.get('/api/admin/providers', requireAuth, requireAdmin, (_req, res) => {
    res.json({
      providers: getAllProviderHealth(),
      budget: getApiBudgetConfig(),
      failedLogs: getFailedRequestLogs(),
      cacheEntries: getCacheEntryCount(),
    });
  });

  app.post('/api/admin/cache/clear', requireAuth, requireAdmin, (_req, res) => {
    clearSearchCache();
    res.json({ ok: true, cacheEntries: getCacheEntryCount() });
  });

  app.post('/api/admin/failed-logs/clear', requireAuth, requireAdmin, (_req, res) => {
    clearFailedRequestLogs();
    res.json({ ok: true, failedLogs: getFailedRequestLogs() });
  });

  app.post('/api/admin/ai-telemetry/clear', requireAuth, requireAdmin, (_req, res) => {
    clearAiTelemetry();
    res.json({ ok: true, telemetry: getAiTelemetry() });
  });

  app.post('/api/admin/budget', requireAuth, requireAdmin, (req, res) => {
    const cap = Number(req.body?.dailyEstimatedCreditCap);
    if (!Number.isFinite(cap) || cap < 50 || cap > 100000) {
      res.status(400).json({ error: 'Budget cap must be between 50 and 100,000 credits.' });
      return;
    }
    const updated = setApiBudgetCap(cap);
    res.json({ dailyEstimatedCreditCap: updated, budget: getApiBudgetConfig() });
  });

  app.post('/api/admin/providers/:id', requireAuth, requireAdmin, (req, res) => {
    const id = req.params.id as ProviderId;
    const validIds: ProviderId[] = [
      'google_maps_search',
      'google_maps_places',
      'google_jobs',
      'linkedin_jobs',
      'scrapingdog',
      'gemini',
      'openstreetmap',
      'foursquare',
      'hunter',
      'brave',
    ];
    if (!validIds.includes(id)) {
      res.status(400).json({ error: 'Unknown provider ID.' });
      return;
    }
    const { enabled, apiKey, clearApiKey, dailyQuotaLimit } = req.body || {};
    if (dailyQuotaLimit !== undefined) {
      const numLimit = Number(dailyQuotaLimit);
      if (!Number.isFinite(numLimit) || numLimit < 1 || numLimit > 10000) {
        res.status(400).json({ error: 'Daily quota limit must be between 1 and 10,000.' });
        return;
      }
    }
    const updated = updateProviderConfig(id, {
      enabled: typeof enabled === 'boolean' ? enabled : undefined,
      apiKey: typeof apiKey === 'string' ? apiKey : undefined,
      clearApiKey: clearApiKey === true,
      dailyQuotaLimit: dailyQuotaLimit !== undefined ? Number(dailyQuotaLimit) : undefined,
    });
    res.json({ provider: updated });
  });

  app.post('/api/admin/providers/:id/test', requireAuth, requireAdmin, async (req, res) => {
    const id = req.params.id as ProviderId;
    try {
      if (id === 'google_maps_search') {
        const result = await searchScrapingdogMaps({
          query: 'Cafe',
          country: 'India',
          city: 'Jaipur',
          state: 'Rajasthan',
          category: 'Cafes',
          service: 'Social Media Management',
        });
        res.json({
          ok: result.configured && !result.error,
          configured: result.configured,
          count: result.leads.length,
          error: result.error,
        });
        return;
      }
      if (id === 'google_maps_places') {
        const searchFirst = await searchScrapingdogMaps({
          query: 'Hawa Mahal Cafe',
          country: 'India',
          city: 'Jaipur',
          state: 'Rajasthan',
          category: 'Cafes',
          service: 'Web Development',
        });
        const sample = searchFirst.leads[0];
        if (!sample || (!sample.providerId && !sample.dataId)) {
          res.json({
            ok: isProviderConfigured('google_maps_places'),
            configured: isProviderConfigured('google_maps_places'),
            count: 0,
            error: searchFirst.error || 'Could not obtain a sample Place ID to test Places enrichment.',
          });
          return;
        }
        const enriched = await enrichPlaceWithGoogleMapsPlaces({
          providerId: sample.providerId,
          dataId: sample.dataId,
          businessName: sample.businessName,
          city: 'Jaipur',
          country: 'India',
        });
        res.json({
          ok: enriched.configured && !enriched.error,
          configured: enriched.configured,
          count: enriched.enriched ? 1 : 0,
          error: enriched.error,
        });
        return;
      }
      if (id === 'google_jobs') {
        const result = await searchGoogleJobsUnified({
          query: 'Web Developer',
          country: 'India',
          location: 'Jaipur, India',
        });
        res.json({
          ok: result.configured && !result.error,
          configured: result.configured,
          count: result.jobs.length,
          error: result.error,
        });
        return;
      }
      if (id === 'linkedin_jobs') {
        const result = await searchLinkedInJobs({
          query: 'Software Engineer',
          country: 'India',
          location: 'Jaipur',
        });
        res.json({
          ok: result.configured && !result.error,
          configured: result.configured,
          count: result.jobs.length,
          error: result.error,
        });
        return;
      }
      if (id === 'scrapingdog') {
        const result = await searchScrapingdogGoogle({
          query: 'Government scholarships India official portal',
          country: 'India',
        });
        res.json({
          ok: result.configured && !result.error,
          configured: result.configured,
          count: result.results.length,
          error: result.error,
        });
        return;
      }
      if (id === 'openstreetmap') {
        const result = await searchOpenStreetMapBusinesses({
          query: 'Cafe',
          city: 'Jaipur',
          state: 'Rajasthan',
          country: 'India',
          category: 'Cafes',
          service: 'SEO',
        });
        res.json({ ok: !result.error, configured: true, count: result.leads.length, error: result.error });
        return;
      }
      if (id === 'gemini') {
        const configured = isProviderConfigured('gemini');
        if (!configured) {
          res.json({
            ok: false,
            configured: false,
            error: 'GEMINI_API_KEY not set in server environment (Settings > Secrets).',
          });
          return;
        }
        try {
          await testGeminiConnection();
          res.json({
            ok: true,
            configured: true,
            count: 1,
            error: null,
          });
        } catch (geminiErr) {
          res.json({
            ok: false,
            configured: true,
            error: geminiErr instanceof Error ? geminiErr.message : 'Gemini API call failed.',
          });
        }
        return;
      }
      if (id === 'foursquare') {
        const result = await searchFoursquarePlaces({
          query: 'Restaurant',
          city: 'Jaipur',
          country: 'India',
          category: 'Restaurants',
          service: 'Photography',
        });
        res.json({
          ok: result.configured && !result.error,
          configured: result.configured,
          count: result.leads.length,
          error: result.error,
        });
        return;
      }
      if (id === 'hunter') {
        const result = await verifyDomainWithHunter('scrapingdog.com');
        res.json({
          ok: result.configured && !result.error,
          configured: result.configured,
          count: result.emails.length,
          error: result.error,
        });
        return;
      }
      if (id === 'brave') {
        const result = await searchBraveWeb('Jaipur restaurants');
        res.json({
          ok: result.configured && !result.error,
          configured: result.configured,
          count: result.results.length,
          error: result.error,
        });
        return;
      }
      res.status(400).json({ error: 'Unknown provider ID.' });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Test failed.' });
    }
  });

  app.get('/api/admin/ai-telemetry', requireAuth, requireAdmin, (_req, res) => {
    res.json({ telemetry: getAiTelemetry() });
  });

  registerLeadScoutRoutes(app);
  registerRailwayRoutes(app);

  // Frontend Vite middleware (dev) or static dist (prod)
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ClientHunt AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ClientHunt AI server:', err);
  process.exit(1);
});
