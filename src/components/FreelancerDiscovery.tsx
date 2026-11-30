import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Database,
  Download,
  ExternalLink,
  Flag,
  Images,
  List,
  Loader2,
  MapPin,
  Map as MapIcon,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { DEMO_BUSINESS_LEADS, DEMO_HIRING_OPPORTUNITIES } from '../data/demoData';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiFetch, apiStreamNdjson } from '../lib/apiClient';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { safeHttpUrl, safeImageUrl } from '../lib/url';
import type { BusinessLead, HiringOpportunity } from '../types/domain';
import { LeafletMap } from './LeafletMap';
import { LeadScoutApp } from '../leadscout/LeadScoutApp';

const BUSINESS_CATEGORIES = [
  'Restaurants and cafes',
  'Hotels and hospitality',
  'Real estate agencies',
  'Coaching institutes',
  'Schools and colleges',
  'Hospitals and clinics',
  'Gyms and fitness centres',
  'Clothing and fashion brands',
  'Startups',
  'E-commerce businesses',
  'Marketing agencies',
  'Local manufacturers',
  'Salons and beauty businesses',
  'Photography studios',
  'Travel agencies',
  'Retail stores',
  'Other local businesses',
];

const JAIPUR_LOCALITIES = [
  'C-Scheme',
  'Malviya Nagar',
  'Vaishali Nagar',
  'Mansarovar',
  'Bani Park',
  'Tonk Road',
  'MI Road',
  'Raja Park',
  'Johari Bazaar',
];

const SERVICE_CATEGORIES = [
  'Social Media Management',
  'Video Editing',
  'Graphic Design',
  'Web Development',
  'App Development',
  'Digital Marketing',
  'SEO',
  'Content Writing',
  'UI/UX Design',
  'AI Automation',
  'Data Analytics',
  'Cloud and DevOps',
  'Cybersecurity',
  'Photography',
  'Other services',
];

export function DiscoverLeadsView({
  onAnalyzeLead,
  onPitchLead,
  onSwitchToAdminProviders,
}: {
  onAnalyzeLead: (lead: BusinessLead) => void;
  onPitchLead: (target: { name: string; context: string; service?: string }) => void;
  onSwitchToAdminProviders?: () => void;
}) {
  const { firebaseUser, isAdmin } = useAuth();
  const { toast } = useToast();
  const [discoveryEngine, setDiscoveryEngine] = useState<'standard' | 'leadscout'>('standard');
  const [showFilters, setShowFilters] = useState(false);

  const [country, setCountry] = useState('India');
  const [state, setState] = useState('Rajasthan');
  const [city, setCity] = useState('Jaipur');
  const [area, setArea] = useState('');
  const [category, setCategory] = useState('Restaurants and cafes');
  const [service, setService] = useState('Social Media Management');
  const [queryText, setQueryText] = useState('');

  // Additional structured filters
  const [businessNameFilter, setBusinessNameFilter] = useState('');
  const [businessSizeFilter, setBusinessSizeFilter] = useState('All');
  const [onlyWebsite, setOnlyWebsite] = useState(false);
  const [onlyInstagram, setOnlyInstagram] = useState(false);
  const [onlyEmail, setOnlyEmail] = useState(false);
  const [onlyPhone, setOnlyPhone] = useState(false);
  const [onlyOpeningHours, setOnlyOpeningHours] = useState(false);
  const [onlyPhoto, setOnlyPhoto] = useState(false);
  const [minRating, setMinRating] = useState(0);
  const [minReviews, setMinReviews] = useState(0);
  const [minScore, setMinScore] = useState(0);
  const [includeOsm, setIncludeOsm] = useState(true);
  const [demoMode, setDemoMode] = useState(false);

  // Search process & gallery controls
  const [targetLimit, setTargetLimit] = useState<number>(20);
  const [multiQueryExpansion, setMultiQueryExpansion] = useState(false);
  const [sortBy, setSortBy] = useState<'recent' | 'score' | 'rating' | 'reviews'>('recent');
  const [perPage, setPerPage] = useState<number>(20);
  const [currentPage, setCurrentPage] = useState<number>(1);

  const [loading, setLoading] = useState(false);
  const [enrichingPlaceId, setEnrichingPlaceId] = useState<string | null>(null);
  const [leads, setLeads] = useState<BusinessLead[]>([]);
  const [providerAlerts, setProviderAlerts] = useState<
    Array<{ provider: string; configured: boolean; enabled: boolean; optional?: boolean; error?: string }>
  >([]);
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [selectedLead, setSelectedLead] = useState<BusinessLead | null>(null);
  const [photoModalLead, setPhotoModalLead] = useState<{ lead: BusinessLead; index: number } | null>(null);
  const [activeCardPhotoIndex, setActiveCardPhotoIndex] = useState<Record<string, number>>({});
  const [failedPhotoUrls, setFailedPhotoUrls] = useState<Set<string>>(() => new Set());
  const [searchHistory, setSearchHistory] = useState<string[]>([]);

  const [searchStats, setSearchStats] = useState<{
    totalFetched: number;
    uniqueResults: number;
    duplicatesRemoved: number;
    pagesFetched: number;
    requestsSent: number;
    failedRequests: number;
    estCredits: number;
    sourcesUsed: string[];
  }>({
    totalFetched: 0,
    uniqueResults: 0,
    duplicatesRemoved: 0,
    pagesFetched: 0,
    requestsSent: 0,
    failedRequests: 0,
    estCredits: 0,
    sourcesUsed: [],
  });

  const [progressState, setProgressState] = useState<{
    active: boolean;
    message: string;
    queriesDone: number;
    queriesTotal: number;
    pagesFetched: number;
    requestsSent: number;
    rawFetched: number;
    uniqueCollected: number;
    estCredits: number;
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  const STORAGE_LEADS_KEY = 'clienthunt_stored_leads_v1';
  const STORAGE_STATS_KEY = 'clienthunt_stored_search_stats_v1';

  useEffect(() => {
    try {
      const savedHist = window.localStorage.getItem('clienthunt_search_history');
      if (savedHist) setSearchHistory(JSON.parse(savedHist));
      const savedLeads = window.localStorage.getItem(STORAGE_LEADS_KEY);
      if (savedLeads) {
        const parsed = JSON.parse(savedLeads) as BusinessLead[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setLeads(parsed);
        }
      }
      const savedStats = window.localStorage.getItem(STORAGE_STATS_KEY);
      if (savedStats) {
        const parsedStats = JSON.parse(savedStats);
        if (parsedStats && typeof parsedStats === 'object') {
          setSearchStats((prev) => ({ ...prev, ...parsedStats }));
        }
      }
    } catch {
      // ignore local storage parse failures
    }
  }, []);

  useEffect(() => {
    if (!photoModalLead) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPhotoModalLead(null);
      } else if (e.key === 'ArrowRight') {
        setPhotoModalLead((prev) => {
          if (!prev) return null;
          const total = getLeadPhotos(prev.lead).length;
          if (total <= 1) return prev;
          return { ...prev, index: (prev.index + 1) % total };
        });
      } else if (e.key === 'ArrowLeft') {
        setPhotoModalLead((prev) => {
          if (!prev) return null;
          const total = getLeadPhotos(prev.lead).length;
          if (total <= 1) return prev;
          return { ...prev, index: (prev.index - 1 + total) % total };
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const [fetchingPhotosLeadId, setFetchingPhotosLeadId] = useState<string | null>(null);
  const fetchedPhotoLeadsRef = useRef<Set<string>>(new Set());

  const markPhotoFailed = (url: string) => {
    setFailedPhotoUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const getLeadPhotos = (lead: BusinessLead): string[] => {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of [lead.photoUrl, ...(lead.photos || [])]) {
      const safe = safeImageUrl(raw);
      if (!safe || failedPhotoUrls.has(safe) || seen.has(safe)) continue;
      seen.add(safe);
      unique.push(safe);
      if (unique.length >= 10) break;
    }
    return unique;
  };

  const shortSourceLabel = (lead: BusinessLead): string => {
    if (lead.isDemo) return 'Sample Demo';
    if (lead.source.toLowerCase().includes('google')) return 'Google Maps';
    if (lead.source.toLowerCase().includes('openstreetmap')) return 'OpenStreetMap';
    if (lead.source.toLowerCase().includes('foursquare')) return 'Foursquare';
    return lead.source;
  };

  const openPhotoGallery = async (lead: BusinessLead, index: number) => {
    setPhotoModalLead({ lead, index });
    const existing = getLeadPhotos(lead);
    if (
      lead.isDemo ||
      existing.length >= 10 ||
      (!lead.dataId && !lead.providerId) ||
      fetchedPhotoLeadsRef.current.has(lead.id)
    ) {
      return;
    }

    fetchedPhotoLeadsRef.current.add(lead.id);
    setFetchingPhotosLeadId(lead.id);
    try {
      const res = await apiFetch<{
        configured: boolean;
        enabled: boolean;
        photos: string[];
      }>('/api/discovery/place-photos', {
        method: 'POST',
        body: JSON.stringify({
          providerId: lead.providerId,
          dataId: lead.dataId,
          businessName: lead.businessName,
        }),
      });
      if (Array.isArray(res.photos) && res.photos.length > 0) {
        const merged = Array.from(
          new Set([...res.photos, lead.photoUrl, ...(lead.photos || [])].filter(Boolean) as string[])
        ).slice(0, 10);
        const updatedLead: BusinessLead = {
          ...lead,
          photoUrl: merged[0] || lead.photoUrl,
          photos: merged,
        };
        setLeads((prev) => {
          const next = prev.map((item) => (item.id === lead.id ? updatedLead : item));
          if (!demoMode) {
            persistStoredLiveLeads(next, searchStats);
          }
          return next;
        });
        setSelectedLead((prev) => (prev && prev.id === lead.id ? updatedLead : prev));
        setPhotoModalLead((prev) =>
          prev && prev.lead.id === lead.id ? { ...prev, lead: updatedLead } : prev
        );
      }
    } catch {
      // keep existing photos silently
    } finally {
      setFetchingPhotosLeadId((prev) => (prev === lead.id ? null : prev));
    }
  };

  const mergeLiveLeads = (existing: BusinessLead[], incoming: BusinessLead[]): BusinessLead[] => {
    const byKey = new Map<string, BusinessLead>();
    const makeKey = (l: BusinessLead) =>
      l.providerId
        ? `pid:${l.providerId}`
        : `${l.businessName.trim().toLowerCase()}|${(l.city || l.location || '').trim().toLowerCase()}`;

    for (const item of existing.filter((l) => !l.isDemo)) {
      byKey.set(makeKey(item), item);
    }
    for (const item of incoming) {
      const k = makeKey(item);
      const prev = byKey.get(k);
      if (prev) {
        const mergedPhotos = Array.from(
          new Set([item.photoUrl, ...(item.photos || []), prev.photoUrl, ...(prev.photos || [])].filter(Boolean) as string[])
        ).slice(0, 10);
        byKey.set(k, {
          ...prev,
          ...item,
          photoUrl: item.photoUrl || prev.photoUrl || mergedPhotos[0],
          photos: mergedPhotos.length > 0 ? mergedPhotos : undefined,
          website: item.website || prev.website,
          hasWebsite: Boolean(item.website || prev.website),
          publicPhone: item.publicPhone || prev.publicPhone,
          publicEmail: item.publicEmail || prev.publicEmail,
        });
      } else {
        byKey.set(k, item);
      }
    }
    // Keep newest incoming leads first while preserving stored order
    const incomingKeys = new Set(incoming.map(makeKey));
    const orderedIncoming = incoming.map((l) => byKey.get(makeKey(l))!).filter(Boolean);
    const orderedExisting = existing
      .filter((l) => !l.isDemo && !incomingKeys.has(makeKey(l)))
      .map((l) => byKey.get(makeKey(l))!)
      .filter(Boolean);
    return [...orderedIncoming, ...orderedExisting];
  };

  const persistStoredLiveLeads = (nextLeads: BusinessLead[], nextStats: typeof searchStats) => {
    try {
      const liveOnly = nextLeads.filter((l) => !l.isDemo).slice(0, 300);
      window.localStorage.setItem(STORAGE_LEADS_KEY, JSON.stringify(liveOnly));
      window.localStorage.setItem(STORAGE_STATS_KEY, JSON.stringify(nextStats));
    } catch {
      // ignore storage quota overflow
    }
  };

  const clearStoredLeads = () => {
    setLeads([]);
    setProviderAlerts([]);
    setCurrentPage(1);
    const zeroStats = {
      totalFetched: 0,
      uniqueResults: 0,
      duplicatesRemoved: 0,
      pagesFetched: 0,
      requestsSent: 0,
      failedRequests: 0,
      estCredits: 0,
      sourcesUsed: [],
    };
    setSearchStats(zeroStats);
    try {
      window.localStorage.removeItem(STORAGE_LEADS_KEY);
      window.localStorage.removeItem(STORAGE_STATS_KEY);
    } catch {
      // ignore
    }
    toast('Cleared stored business leads', 'info');
  };

  const cancelSearch = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  };

  const executeDiscovery = async (overrideArea?: string) => {
    const activeArea = overrideArea !== undefined ? overrideArea : area;
    if (demoMode) {
      const demoResults = (
        activeArea
          ? DEMO_BUSINESS_LEADS.filter((l) =>
              l.location.toLowerCase().includes(activeArea.toLowerCase())
            )
          : DEMO_BUSINESS_LEADS
      ).slice(0, targetLimit);
      setLeads(demoResults);
      setCurrentPage(1);
      setProviderAlerts([]);
      setSearchStats({
        totalFetched: demoResults.length,
        uniqueResults: demoResults.length,
        duplicatesRemoved: 0,
        pagesFetched: 1,
        requestsSent: 1,
        failedRequests: 0,
        estCredits: 0,
        sourcesUsed: ['Sample Demo Dataset'],
      });
      toast(activeArea ? `Filtered Sample Demo leads for ${activeArea}` : 'Loaded Sample Demo leads (Jaipur)', 'info');
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setCurrentPage(1);
    setProgressState({
      active: true,
      message: `Starting discovery for "${queryText.trim() || category}" in ${activeArea ? `${activeArea}, ` : ''}${city}...`,
      queriesDone: 0,
      queriesTotal: multiQueryExpansion ? 5 : 1,
      pagesFetched: 0,
      requestsSent: 0,
      rawFetched: 0,
      uniqueCollected: 0,
      estCredits: 0,
    });

    const baseExistingLive = leads.filter((l) => !l.isDemo);
    let latestMerged = baseExistingLive;
    let latestStatsSnapshot = { ...searchStats };
    let receivedDone = false;

    try {
      const label = `${category} · ${activeArea ? `${activeArea}, ` : ''}${city} (${service})`;
      const nextHist = [label, ...searchHistory.filter((x) => x !== label)].slice(0, 6);
      setSearchHistory(nextHist);
      window.localStorage.setItem('clienthunt_search_history', JSON.stringify(nextHist));

      await apiStreamNdjson<{
        type: 'progress' | 'done' | 'error';
        message?: string;
        error?: string;
        leads?: BusinessLead[];
        duplicatesRemoved?: number;
        flaggedCount?: number;
        providers?: Array<{
          provider: string;
          configured: boolean;
          enabled: boolean;
          optional?: boolean;
          error?: string;
        }>;
        stats?: {
          queriesDone: number;
          queriesTotal: number;
          pagesFetched: number;
          requestsSent: number;
          failedRequests: number;
          rawFetched: number;
          uniqueCollected: number;
          duplicatesRemoved: number;
          estCredits: number;
          sourcesUsed: string[];
        };
      }>(
        '/api/discovery/businesses/stream',
        {
          query: queryText,
          country,
          state,
          city,
          area: activeArea,
          locality: activeArea,
          category,
          service,
          includeOsm,
          includeFoursquare: true,
          targetLimit,
          multiQueryExpansion,
        },
        (evt) => {
          if (evt.type === 'error') {
            throw new Error(evt.error || 'Streaming discovery failed.');
          }
          if (evt.stats) {
            const st = evt.stats;
            latestStatsSnapshot = {
              totalFetched: st.rawFetched,
              uniqueResults: st.uniqueCollected,
              duplicatesRemoved: st.duplicatesRemoved,
              pagesFetched: st.pagesFetched,
              requestsSent: st.requestsSent,
              failedRequests: st.failedRequests,
              estCredits: st.estCredits,
              sourcesUsed: st.sourcesUsed || [],
            };
            setSearchStats(latestStatsSnapshot);
            setProgressState((prev) => ({
              active: evt.type !== 'done',
              message: evt.message || prev?.message || 'Discovering businesses...',
              queriesDone: st.queriesDone,
              queriesTotal: st.queriesTotal,
              pagesFetched: st.pagesFetched,
              requestsSent: st.requestsSent,
              rawFetched: st.rawFetched,
              uniqueCollected: st.uniqueCollected,
              estCredits: st.estCredits,
            }));
          } else if (evt.message) {
            setProgressState((prev) =>
              prev ? { ...prev, message: evt.message! } : null
            );
          }

          if (Array.isArray(evt.leads)) {
            latestMerged = mergeLiveLeads(baseExistingLive, evt.leads);
            setLeads(latestMerged);
          }
          if (Array.isArray(evt.providers) && evt.providers.length > 0) {
            setProviderAlerts(evt.providers);
          }
          if (evt.type === 'done') {
            receivedDone = true;
            persistStoredLiveLeads(latestMerged, latestStatsSnapshot);
            if ((evt.leads?.length || 0) > 0) {
              toast(`Collected ${evt.leads!.length} unique leads (${latestMerged.length} total stored)`, 'success');
            } else {
              toast('Search completed with 0 new live results', 'info', 'Check provider configuration or toggle Sample Demo Mode to preview.');
            }
          }
        },
        controller.signal
      );

      if (!receivedDone && latestMerged.length > baseExistingLive.length) {
        persistStoredLiveLeads(latestMerged, latestStatsSnapshot);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        persistStoredLiveLeads(latestMerged, latestStatsSnapshot);
        toast('Search cancelled — kept collected results', 'info');
      } else {
        toast('Discovery search failed', 'error', err instanceof Error ? err.message : undefined);
      }
    } finally {
      abortControllerRef.current = null;
      setLoading(false);
      setProgressState(null);
    }
  };

  const runSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    await executeDiscovery();
  };

  const exploreNextLocality = async () => {
    const idx = JAIPUR_LOCALITIES.findIndex((l) => l.toLowerCase() === area.trim().toLowerCase());
    const nextLoc = JAIPUR_LOCALITIES[(idx + 1) % JAIPUR_LOCALITIES.length];
    setCity('Jaipur');
    setState('Rajasthan');
    setCountry('India');
    setArea(nextLoc);
    await executeDiscovery(nextLoc);
  };

  const safeId = (raw: string) =>
    raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 120) || `lead_${Date.now()}`;

  const handleSaveLead = async (lead: BusinessLead) => {
    if (!firebaseUser) return;
    const safePhoto = safeImageUrl(lead.photoUrl);
    const safePhotos = (lead.photos || [])
      .map((u) => safeImageUrl(u))
      .filter((u): u is string => Boolean(u))
      .map((u) => u.slice(0, 590))
      .slice(0, 10);
    try {
      await addDoc(collection(db, 'savedLeads'), {
        ownerId: firebaseUser.uid,
        leadId: safeId(lead.id),
        businessName: lead.businessName.slice(0, 195),
        category: lead.category.slice(0, 95),
        location: lead.location.slice(0, 195),
        website: (lead.website || '').slice(0, 390),
        publicPhone: (lead.publicPhone || '').slice(0, 55),
        publicEmail: (lead.publicEmail || '').slice(0, 250),
        source: lead.source.slice(0, 75),
        sourceUrl: (lead.sourceUrl || '').slice(0, 590),
        ...(safePhoto ? { photoUrl: safePhoto.slice(0, 590) } : {}),
        ...(safePhotos.length > 0 ? { photos: safePhotos } : {}),
        opportunityScore: Math.min(100, Math.max(0, Number(lead.opportunityScore) || 0)),
        suggestedServices: (lead.suggestedServices || []).slice(0, 12),
        isDemo: Boolean(lead.isDemo),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      toast('Lead saved to Saved Leads', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'savedLeads');
    }
  };

  const handleAddToCrm = async (lead: BusinessLead) => {
    if (!firebaseUser) return;
    const safePhoto = safeImageUrl(lead.photoUrl);
    try {
      await addDoc(collection(db, 'crmPipelines'), {
        ownerId: firebaseUser.uid,
        leadId: safeId(lead.id),
        businessName: lead.businessName.slice(0, 195),
        category: lead.category.slice(0, 95),
        location: lead.location.slice(0, 195),
        source: lead.source.slice(0, 75),
        ...(safePhoto ? { photoUrl: safePhoto.slice(0, 590) } : {}),
        status: 'New',
        estimatedValue: 15000,
        notes: (lead.aiExplanation || '').slice(0, 2900),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      toast('Added to CRM Pipeline', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'crmPipelines');
    }
  };

  const handleReportLead = async (lead: BusinessLead) => {
    if (!firebaseUser) return;
    try {
      await addDoc(collection(db, 'abuseReports'), {
        reporterId: firebaseUser.uid,
        targetType: 'lead',
        targetId: safeId(lead.id),
        reason: 'Inaccurate or outdated business record',
        details: `Reported "${lead.businessName}" from ${lead.source}`.slice(0, 1400),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      toast('Report submitted for admin review', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'abuseReports');
    }
  };

  const handleEnrichPlace = async (lead: BusinessLead) => {
    setEnrichingPlaceId(lead.id);
    try {
      const res = await apiFetch<{
        configured: boolean;
        enabled?: boolean;
        cached?: boolean;
        enriched: Partial<BusinessLead> | null;
        error?: string;
      }>('/api/discovery/places-enrich', {
        method: 'POST',
        body: JSON.stringify({
          leadId: lead.id,
          providerId: lead.providerId,
          dataId: lead.dataId,
          businessName: lead.businessName,
          city: lead.city || city,
          country: lead.country || country,
        }),
      });
      if (!res.configured) {
        toast('Google Maps Places API not configured', 'info', 'Configure GOOGLE_MAPS_PLACES_API in server secrets or Admin Data Sources.');
        return;
      }
      if (!res.enriched) {
        toast(
          res.error ? 'Places enrichment failed' : 'Places enrichment returned no additional fields',
          res.error ? 'error' : 'info',
          res.error
        );
        return;
      }
      const details = res.enriched;
      const mergeLead = (item: BusinessLead): BusinessLead => ({
        ...item,
        address: details.address || item.address,
        website: details.website || item.website,
        hasWebsite: Boolean(details.website || item.website),
        publicPhone: details.publicPhone || item.publicPhone,
        rating: details.rating ?? item.rating,
        reviewCount: details.reviewCount ?? item.reviewCount,
        openingHours: details.openingHours?.length ? details.openingHours : item.openingHours,
        photoUrl: details.photoUrl || item.photoUrl,
        photos: details.photos?.length ? details.photos : item.photos,
        sourceUrl: details.sourceUrl || item.sourceUrl,
        latitude: details.latitude ?? item.latitude,
        longitude: details.longitude ?? item.longitude,
        placesEnriched: true,
        placesEnrichedAt: details.placesEnrichedAt || new Date().toISOString(),
      });
      setLeads((prev) => prev.map((l) => (l.id === lead.id ? mergeLead(l) : l)));
      setSelectedLead((prev) => (prev && prev.id === lead.id ? mergeLead(prev) : prev));
      toast(
        res.cached
          ? 'Business record enriched from Places cache'
          : 'Business record enriched with verified Places details',
        'success'
      );
    } catch (err) {
      toast('Places enrichment failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setEnrichingPlaceId(null);
    }
  };

  const handleEnrichEmail = async (lead: BusinessLead) => {
    if (!lead.website) {
      toast('No website available for domain email lookup', 'info');
      return;
    }
    try {
      const res = await apiFetch<{
        configured: boolean;
        emails: Array<{ email: string; verificationStatus: 'verified' | 'unverified' }>;
        error?: string;
      }>('/api/discovery/enrich-email', {
        method: 'POST',
        body: JSON.stringify({ website: lead.website }),
      });
      if (!res.configured) {
        toast('Hunter.io not configured', 'info', 'Configure HUNTER_API_KEY in server secrets or Admin Data Sources.');
        return;
      }
      if (res.emails.length === 0) {
        toast(
          res.error ? 'Email enrichment failed' : 'No verified public emails returned by Hunter.io',
          res.error ? 'error' : 'info',
          res.error
        );
        return;
      }
      const best = res.emails[0];
      setLeads((prev) =>
        prev.map((item) =>
          item.id === lead.id
            ? { ...item, publicEmail: best.email, emailVerificationStatus: best.verificationStatus }
            : item
        )
      );
      toast(`Found ${best.email} (${best.verificationStatus})`, 'success');
    } catch (err) {
      toast('Email enrichment failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const filtered = useMemo(() => {
    const base = leads.filter((l) => {
      if (businessNameFilter.trim() && !l.businessName.toLowerCase().includes(businessNameFilter.trim().toLowerCase())) {
        return false;
      }
      if (businessSizeFilter !== 'All' && (l.businessSize || '').toLowerCase() !== businessSizeFilter.toLowerCase()) {
        return false;
      }
      if (onlyWebsite && !l.hasWebsite) return false;
      if (onlyInstagram && !l.hasInstagram) return false;
      if (onlyEmail && !l.publicEmail) return false;
      if (onlyPhone && !l.publicPhone) return false;
      if (onlyOpeningHours && (!l.openingHours || l.openingHours.length === 0)) return false;
      if (onlyPhoto && getLeadPhotos(l).length === 0) return false;
      if (minRating > 0 && (l.rating || 0) < minRating) return false;
      if (minReviews > 0 && (l.reviewCount || 0) < minReviews) return false;
      if (l.opportunityScore < minScore) return false;
      return true;
    });

    if (sortBy === 'score') {
      return [...base].sort((a, b) => (b.opportunityScore || 0) - (a.opportunityScore || 0));
    }
    if (sortBy === 'rating') {
      return [...base].sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.reviewCount || 0) - (a.reviewCount || 0));
    }
    if (sortBy === 'reviews') {
      return [...base].sort((a, b) => (b.reviewCount || 0) - (a.reviewCount || 0));
    }
    return base;
  }, [
    leads,
    businessNameFilter,
    businessSizeFilter,
    onlyWebsite,
    onlyInstagram,
    onlyEmail,
    onlyPhone,
    onlyOpeningHours,
    onlyPhoto,
    minRating,
    minReviews,
    minScore,
    sortBy,
    failedPhotoUrls,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(currentPage, totalPages);
  const pagedLeads = filtered.slice((safePage - 1) * perPage, safePage * perPage);

  const exportCsv = () => {
    if (filtered.length === 0) return;
    const headers = ['Business Name', 'Category', 'Location', 'Website', 'Phone', 'Email', 'Photo URL', 'Rating', 'Reviews', 'Source', 'Score', 'Demo'];
    const rows = filtered.map((l) => [
      l.businessName,
      l.category,
      l.location,
      l.website || 'Not available',
      l.publicPhone || 'Not available',
      l.publicEmail || 'Not available',
      safeImageUrl(l.photoUrl) || 'Not available',
      l.rating != null ? String(l.rating) : 'Not available',
      l.reviewCount != null ? String(l.reviewCount) : 'Not available',
      l.source,
      String(l.opportunityScore),
      String(l.isDemo),
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clienthunt-leads-${city.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeFilterCount =
    [
      onlyWebsite,
      onlyInstagram,
      onlyEmail,
      onlyPhone,
      onlyOpeningHours,
      onlyPhoto,
      !includeOsm,
      multiQueryExpansion,
    ].filter(Boolean).length +
    (area.trim() ? 1 : 0) +
    (businessNameFilter.trim() ? 1 : 0) +
    (businessSizeFilter !== 'All' ? 1 : 0) +
    (minRating > 0 ? 1 : 0) +
    (minReviews > 0 ? 1 : 0) +
    (minScore > 0 ? 1 : 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
            Business Leads · Advisory Opportunity Analysis
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-950 dark:text-white mt-0.5">
            Business Lead Discovery
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Discover local businesses from Google Maps &amp; OpenStreetMap, inspect photos, and audit opportunities.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {discoveryEngine === 'standard' && (
            <>
              <button
                type="button"
                onClick={exploreNextLocality}
                className="px-3 py-2 rounded-lg border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Next Locality
              </button>
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0">
                <input
                  type="checkbox"
                  checked={demoMode}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setDemoMode(next);
                    setCurrentPage(1);
                    if (next) {
                      const slicedDemo = DEMO_BUSINESS_LEADS.slice(0, targetLimit);
                      setLeads(slicedDemo);
                      setProviderAlerts([]);
                      setSearchStats({
                        totalFetched: slicedDemo.length,
                        uniqueResults: slicedDemo.length,
                        duplicatesRemoved: 0,
                        pagesFetched: 1,
                        requestsSent: 1,
                        failedRequests: 0,
                        estCredits: 0,
                        sourcesUsed: ['Sample Demo Dataset'],
                      });
                    } else {
                      try {
                        const savedLeads = window.localStorage.getItem(STORAGE_LEADS_KEY);
                        const parsed = savedLeads ? (JSON.parse(savedLeads) as BusinessLead[]) : [];
                        setLeads(Array.isArray(parsed) ? parsed : []);
                        const savedStats = window.localStorage.getItem(STORAGE_STATS_KEY);
                        if (savedStats) {
                          setSearchStats(JSON.parse(savedStats));
                        } else {
                          setSearchStats({
                            totalFetched: 0,
                            uniqueResults: 0,
                            duplicatesRemoved: 0,
                            pagesFetched: 0,
                            requestsSent: 0,
                            failedRequests: 0,
                            estCredits: 0,
                            sourcesUsed: [],
                          });
                        }
                      } catch {
                        setLeads([]);
                      }
                    }
                  }}
                  className="rounded"
                />
                Sample Demo
              </label>
              {filtered.length > 0 && (
                <button
                  onClick={exportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Export CSV
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Mode switcher: Structured Search vs LeadScout Agent */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 dark:bg-[#0B1120] border border-slate-200/70 dark:border-slate-800/80 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setDiscoveryEngine('standard')}
          className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            discoveryEngine === 'standard'
              ? 'bg-white dark:bg-[#10182B] text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Business Lead Search
        </button>
        <button
          type="button"
          onClick={() => setDiscoveryEngine('leadscout')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            discoveryEngine === 'leadscout'
              ? 'bg-white dark:bg-[#10182B] text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          LeadScout Agent (Hinglish)
        </button>
      </div>

      {discoveryEngine === 'leadscout' ? (
        <LeadScoutApp embedded />
      ) : (
        <>
      {/* Streamlined Primary Search Bar + Collapsible Filters */}
      <form
        onSubmit={runSearch}
        className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-4 sm:p-5 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">City</label>
            <input value={city} onChange={(e) => setCity(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Business Category</label>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm">
              {BUSINESS_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Your Freelance Service</label>
            <select value={service} onChange={(e) => setService(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm">
              {SERVICE_CATEGORIES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Keyword (Optional)</label>
            <input value={queryText} onChange={(e) => setQueryText(e.target.value)} placeholder="e.g. specialty cafe, boutique" className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                showFilters || activeFilterCount > 0
                  ? 'border-blue-500/60 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
              {showFilters ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            <select
              value={targetLimit}
              onChange={(e) => {
                const nextLimit = Number(e.target.value);
                setTargetLimit(nextLimit);
                if (demoMode) {
                  const demoResults = (
                    area.trim()
                      ? DEMO_BUSINESS_LEADS.filter((l) =>
                          l.location.toLowerCase().includes(area.trim().toLowerCase())
                        )
                      : DEMO_BUSINESS_LEADS
                  ).slice(0, nextLimit);
                  setLeads(demoResults);
                  setCurrentPage(1);
                }
              }}
              disabled={loading}
              aria-label="Number of leads"
              className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs font-medium cursor-pointer disabled:opacity-60"
            >
              <option value={10}>Leads: 10</option>
              <option value={20}>Leads: 20</option>
              <option value={50}>Leads: 50</option>
              <option value={100}>Leads: 100</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as 'recent' | 'score' | 'rating' | 'reviews');
                setCurrentPage(1);
              }}
              aria-label="Sort results"
              className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs font-medium cursor-pointer"
            >
              <option value="recent">Sort: Most Recent</option>
              <option value="score">Sort: Highest Score</option>
              <option value="rating">Sort: Highest Rating</option>
              <option value="reviews">Sort: Most Reviews</option>
            </select>

            <div className="flex items-center gap-1 p-1 bg-slate-100/90 dark:bg-[#070C17] border border-slate-200/70 dark:border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${viewMode === 'list' ? 'bg-white dark:bg-[#10182B] text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'}`}
              >
                <List className="w-3.5 h-3.5 inline mr-1" /> List
              </button>
              <button
                type="button"
                onClick={() => setViewMode('map')}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${viewMode === 'map' ? 'bg-white dark:bg-[#10182B] text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'}`}
              >
                <MapIcon className="w-3.5 h-3.5 inline mr-1" /> Map
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm shadow-blue-600/20 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-70"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            {loading ? 'Searching...' : demoMode ? 'Load Sample Leads' : 'Discover Businesses'}
          </button>
        </div>

        {showFilters && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800/80 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Country</label>
                <input value={country} onChange={(e) => setCountry(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">State</label>
                <input value={state} onChange={(e) => setState(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Neighborhood / Locality</label>
                <input value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. C-Scheme, Malviya Nagar" className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Filter by Business Name</label>
                <input value={businessNameFilter} onChange={(e) => setBusinessNameFilter(e.target.value)} placeholder="Filter returned results..." className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500 mr-1">Localities:</span>
              {JAIPUR_LOCALITIES.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => {
                    setArea(loc);
                    executeDiscovery(loc);
                  }}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    area.toLowerCase() === loc.toLowerCase()
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {loc}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={onlyWebsite} onChange={(e) => setOnlyWebsite(e.target.checked)} className="rounded" /> Has website
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={onlyInstagram} onChange={(e) => setOnlyInstagram(e.target.checked)} className="rounded" /> Has Instagram
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={onlyEmail} onChange={(e) => setOnlyEmail(e.target.checked)} className="rounded" /> Has email
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={onlyPhone} onChange={(e) => setOnlyPhone(e.target.checked)} className="rounded" /> Has phone
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={onlyOpeningHours} onChange={(e) => setOnlyOpeningHours(e.target.checked)} className="rounded" /> Has hours
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={onlyPhoto} onChange={(e) => setOnlyPhoto(e.target.checked)} className="rounded" /> Has photo
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={includeOsm} onChange={(e) => setIncludeOsm(e.target.checked)} className="rounded" /> OpenStreetMap
              </label>
              <label className="inline-flex items-center gap-1.5">
                Min Rating:
                <input type="number" step="0.5" min={0} max={5} value={minRating} onChange={(e) => setMinRating(Number(e.target.value) || 0)} className="w-14 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] font-mono tabular-nums" />
              </label>
              <label className="inline-flex items-center gap-1.5">
                Min Reviews:
                <input type="number" min={0} value={minReviews} onChange={(e) => setMinReviews(Number(e.target.value) || 0)} className="w-16 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] font-mono tabular-nums" />
              </label>
              <label className="inline-flex items-center gap-1.5">
                Min Score:
                <input type="number" min={0} max={100} value={minScore} onChange={(e) => setMinScore(Number(e.target.value) || 0)} className="w-16 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] font-mono tabular-nums" />
              </label>
              <select
                value={businessSizeFilter}
                onChange={(e) => setBusinessSizeFilter(e.target.value)}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17]"
              >
                <option value="All">All Sizes</option>
                <option value="Solo">Solo</option>
                <option value="Growing local institute">Local / Growing</option>
                <option value="Mid-size local hospitality">Mid-size</option>
              </select>
            </div>

            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#070C17] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                  <Database className="w-3.5 h-3.5 text-blue-500" />
                  <span>Target Limit:</span>
                  <select
                    value={targetLimit}
                    onChange={(e) => setTargetLimit(Number(e.target.value))}
                    disabled={loading}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] font-medium cursor-pointer"
                  >
                    <option value={10}>10 leads</option>
                    <option value={20}>20 leads</option>
                    <option value={50}>50 leads</option>
                    <option value={100}>100 leads</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={multiQueryExpansion}
                    onChange={(e) => setMultiQueryExpansion(e.target.checked)}
                    disabled={loading}
                    className="rounded"
                  />
                  Multi-Query Expansion
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                  <span>Per Page:</span>
                  <select
                    value={perPage}
                    onChange={(e) => {
                      setPerPage(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] font-mono tabular-nums font-medium cursor-pointer"
                  >
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </label>
                {!demoMode && leads.length > 0 && !loading && (
                  <button
                    type="button"
                    onClick={clearStoredLeads}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/30 dark:hover:text-rose-400 cursor-pointer whitespace-nowrap shrink-0"
                    title="Clear stored live leads"
                  >
                    <Trash2 className="w-3 h-3" /> Clear
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {searchHistory.length > 0 && (
          <div className="pt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Recent:</span>
            {searchHistory.map((h) => (
              <span key={h} className="text-slate-600 dark:text-slate-300">
                {h} ·
              </span>
            ))}
          </div>
        )}
      </form>

      {/* Live Streaming Search Progress Panel */}
      {progressState && (
        <div className="rounded-2xl border border-blue-500/40 bg-blue-50/60 dark:bg-[#0D162B] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm font-medium text-slate-900 dark:text-white min-w-0">
              <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
              <span className="truncate">{progressState.message}</span>
            </div>
            <button
              type="button"
              onClick={cancelSearch}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" /> Cancel Search
            </button>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-blue-600 dark:bg-blue-500 transition-all duration-300"
              style={{
                width: `${Math.min(
                  100,
                  Math.max(8, Math.round((progressState.uniqueCollected / Math.max(1, targetLimit)) * 100))
                )}%`,
              }}
            />
          </div>
          <p className="text-xs font-mono tabular-nums text-blue-700 dark:text-blue-400 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Queries: {progressState.queriesDone}/{progressState.queriesTotal}</span>
            <span>Pages fetched: {progressState.pagesFetched}</span>
            <span>Requests: {progressState.requestsSent}</span>
            <span>Raw fetched: {progressState.rawFetched}</span>
            <span>Unique collected: {progressState.uniqueCollected} / {targetLimit}</span>
            <span>Est. credits: ~{progressState.estCredits}</span>
          </p>
        </div>
      )}

      {/* Database & Search Telemetry Bar */}
      {(leads.length > 0 || searchStats.totalFetched > 0 || loading) && (
        <div className="rounded-2xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-500 shrink-0" />
              <span>
                Showing {pagedLeads.length} on this page · {filtered.length} matching · {leads.length} total stored
              </span>
            </div>
            {totalPages > 1 && (
              <span className="text-slate-500 dark:text-slate-400">
                Page {safePage} of {totalPages}
              </span>
            )}
          </div>
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs">
            <div>
              <p className="text-slate-500 dark:text-slate-400">Total Fetched</p>
              <p className="mt-0.5 font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                {searchStats.totalFetched}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Unique Results</p>
              <p className="mt-0.5 font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                {searchStats.uniqueResults || leads.length}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Duplicates Removed</p>
              <p className="mt-0.5 font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                {searchStats.duplicatesRemoved}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Pages Fetched</p>
              <p className="mt-0.5 font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                {searchStats.pagesFetched}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Requests Sent</p>
              <p className="mt-0.5 font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                {searchStats.requestsSent}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Failed Requests</p>
              <p className="mt-0.5 font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                {searchStats.failedRequests}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Est. API Credits</p>
              <p className="mt-0.5 font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                ~{searchStats.estCredits}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-slate-500 dark:text-slate-400">Sources Used</p>
              <p
                className="mt-0.5 font-semibold text-slate-900 dark:text-white truncate"
                title={searchStats.sourcesUsed.join(', ') || 'None yet'}
              >
                {searchStats.sourcesUsed.length > 0 ? searchStats.sourcesUsed.join(', ') : '—'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Honest Provider Status Alerts */}
      {(() => {
        const primaryHealthy = providerAlerts.some(
          (p) => !p.optional && p.configured && p.enabled && !p.error
        );
        const visibleBizAlerts = providerAlerts.filter((p) => {
          if (!p.configured || p.error) {
            if (p.optional && (primaryHealthy || leads.length > 0)) return false;
            return true;
          }
          return false;
        });
        if (visibleBizAlerts.length === 0) return null;
        return (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-2">
            {visibleBizAlerts.map((p) => (
              <div key={p.provider} className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                <span className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <strong>{p.provider}:</strong> {p.error || 'Provider not configured.'}
                </span>
                <div className="flex items-center gap-3">
                  {isAdmin && onSwitchToAdminProviders && (
                    <button onClick={onSwitchToAdminProviders} className="font-semibold underline cursor-pointer">
                      Configure in Admin Data Sources
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setDemoMode(true);
                      setLeads(DEMO_BUSINESS_LEADS);
                      setProviderAlerts([]);
                    }}
                    className="font-semibold underline cursor-pointer"
                  >
                    Preview Sample Demo Data
                  </button>
                </div>
              </div>
            ))}
          </div>
        );
      })()}

      {/* Loading Skeletons (when no leads visible yet) / Empty / Map / Results Grid */}
      {loading && pagedLeads.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="rounded-2xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-5 space-y-4 animate-pulse">
              <div className="h-44 rounded-xl bg-slate-200 dark:bg-slate-800/70" />
              <div className="grid grid-cols-4 gap-2">
                <div className="h-14 rounded-lg bg-slate-200 dark:bg-slate-800/70" />
                <div className="h-14 rounded-lg bg-slate-200 dark:bg-slate-800/70" />
                <div className="h-14 rounded-lg bg-slate-200 dark:bg-slate-800/70" />
                <div className="h-14 rounded-lg bg-slate-200 dark:bg-slate-800/70" />
              </div>
              <div className="h-5 w-2/3 rounded bg-slate-200 dark:bg-slate-800/70" />
              <div className="h-4 w-full rounded bg-slate-200 dark:bg-slate-800/70" />
              <div className="h-16 w-full rounded bg-slate-200 dark:bg-slate-800/70" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#10182B] p-10 text-center">
          <Search className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            No Business Leads Loaded Yet
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Click &ldquo;Discover Businesses&rdquo; to stream live leads from Google Maps Search &amp; OpenStreetMap, or enable Sample Demo Mode to explore Jaipur sample leads with photos.
          </p>
        </div>
      ) : viewMode === 'map' ? (
        <LeafletMap leads={filtered} onSelectLead={(l) => setSelectedLead(l)} heightClass="h-[520px]" cityHint={city} />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {pagedLeads.map((lead) => {
              const cardPhotos = getLeadPhotos(lead);
              const rawIdx = activeCardPhotoIndex[lead.id] ?? 0;
              const activeIdx = cardPhotos.length > 0 ? Math.min(rawIdx, cardPhotos.length - 1) : 0;
              const heroPhoto = cardPhotos[activeIdx];

              return (
                <article
                  key={lead.id}
                  className="rounded-2xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-5 flex flex-col justify-between"
                >
                  <div>
                    {/* Hero Photo + 4-Thumbnail Gallery */}
                    {heroPhoto && (
                      <div className="mb-4">
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => openPhotoGallery(lead, activeIdx)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openPhotoGallery(lead, activeIdx);
                            }
                          }}
                          className="relative w-full h-44 sm:h-48 rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800/80 bg-slate-100 dark:bg-slate-900 group cursor-pointer"
                        >
                          <img
                            src={heroPhoto}
                            alt={`${lead.businessName} photo ${activeIdx + 1}`}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={() => markPhotoFailed(heroPhoto)}
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                          />
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />
                          <span className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded-md bg-black/60 backdrop-blur-xs text-white text-[11px] font-medium">
                            {shortSourceLabel(lead)}
                          </span>
                          <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/60 backdrop-blur-xs text-white text-[11px] font-mono tabular-nums font-medium">
                            {`${cardPhotos.length} ${cardPhotos.length === 1 ? 'photo' : 'photos'}`}
                          </span>
                        </div>

                        {cardPhotos.length > 1 && (
                          <div className="mt-2 grid grid-cols-4 gap-2">
                            {cardPhotos.slice(0, 4).map((thumbUrl, idx) => (
                              <button
                                key={`${lead.id}-thumb-${idx}`}
                                type="button"
                                onClick={() =>
                                  setActiveCardPhotoIndex((prev) => ({
                                    ...prev,
                                    [lead.id]: idx,
                                  }))
                                }
                                className={`h-14 rounded-lg overflow-hidden border transition-all cursor-pointer bg-slate-100 dark:bg-slate-900 ${
                                  idx === activeIdx
                                    ? 'border-blue-500 ring-2 ring-blue-500/40 opacity-100'
                                    : 'border-slate-200/80 dark:border-slate-800/80 opacity-85 hover:opacity-100'
                                }`}
                                title={`Preview photo ${idx + 1}`}
                              >
                                <img
                                  src={thumbUrl}
                                  alt={`${lead.businessName} thumbnail ${idx + 1}`}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={() => markPhotoFailed(thumbUrl)}
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {lead.category} · {lead.source}
                          {lead.placesEnriched ? ' · Places Enriched' : ''}
                          {lead.isDemo ? ' · Sample Demo' : ''}
                          {lead.possibleDuplicate ? ' · Possible Duplicate' : ''}
                        </p>
                        <h3 className="mt-1 text-lg font-bold text-slate-950 dark:text-white break-words">
                          {lead.businessName}
                        </h3>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <span className="text-[11px] text-slate-400 block">Opportunity</span>
                        <span className="text-lg font-bold text-blue-600 dark:text-blue-400">
                          {lead.opportunityScore}/100
                        </span>
                      </div>
                    </div>

                    <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span>{lead.address || lead.location}</span>
                    </p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>
                        Website:{' '}
                        {(() => {
                          const websiteHref = safeHttpUrl(lead.website, { allowBareDomain: true });
                          if (websiteHref) {
                            return (
                              <a href={websiteHref} target="_blank" rel="noreferrer" className="text-blue-600 dark:text-blue-400 hover:underline">
                                {lead.website}
                              </a>
                            );
                          }
                          return lead.website && lead.website.toLowerCase() !== 'not available' ? lead.website : 'Not available';
                        })()}
                      </span>
                      <span className="font-mono tabular-nums">Phone: {lead.publicPhone || 'Not available'}</span>
                      {lead.publicEmail && (
                        <span>
                          Email: {lead.publicEmail} {lead.emailVerificationStatus ? `(${lead.emailVerificationStatus})` : ''}
                        </span>
                      )}
                      {lead.rating != null && (
                        <span className="font-mono tabular-nums">
                          Rating: {lead.rating.toFixed(1)} ({lead.reviewCount ?? 0} reviews)
                        </span>
                      )}
                    </div>

                    {lead.openingHours && lead.openingHours.length > 0 && (
                      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                        Hours: {lead.openingHours.slice(0, 2).join(' · ')}
                      </p>
                    )}

                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        AI-Suggested Opportunity (Not verified hiring intent)
                      </p>
                      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {lead.aiExplanation}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Suggested Services: {lead.suggestedServices.join(' · ')}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => onAnalyzeLead(lead)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" /> Analyze with AI
                      </button>
                      <button
                        onClick={() =>
                          onPitchLead({
                            name: lead.businessName,
                            context: `${lead.category} in ${lead.location}. ${lead.website ? `Website: ${lead.website}. ` : 'No website listed. '}${lead.aiExplanation}`,
                            service: lead.suggestedServices[0] || service,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Generate Pitch
                      </button>
                      {!lead.isDemo && (
                        <button
                          onClick={() => handleEnrichPlace(lead)}
                          disabled={enrichingPlaceId === lead.id}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {enrichingPlaceId === lead.id ? 'Enriching...' : lead.placesEnriched ? 'Re-Enrich Place' : 'Enrich Place'}
                        </button>
                      )}
                      <button
                        onClick={() => handleSaveLead(lead)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Bookmark className="w-3.5 h-3.5" /> Save
                      </button>
                      <button
                        onClick={() => handleAddToCrm(lead)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" /> CRM
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {cardPhotos.length > 0 && (
                        <button
                          type="button"
                          onClick={() => openPhotoGallery(lead, activeIdx)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-blue-500/40 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Images className="w-3.5 h-3.5" /> View Photos ({cardPhotos.length})
                        </button>
                      )}
                      <button
                        onClick={() => setSelectedLead(lead)}
                        className="px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        View Details
                      </button>
                      {lead.website && !lead.publicEmail && (
                        <button
                          onClick={() => handleEnrichEmail(lead)}
                          className="px-2.5 py-1.5 text-xs text-violet-600 dark:text-violet-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Find Email
                        </button>
                      )}
                      {(() => {
                        const sourceHref = safeHttpUrl(lead.sourceUrl);
                        return sourceHref ? (
                          <a
                            href={sourceHref}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
                          >
                            Source <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : null;
                      })()}
                      <button
                        onClick={() => handleReportLead(lead)}
                        className="ml-auto p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Report inaccurate information"
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Page {safePage} of {totalPages} · Showing {pagedLeads.length} of {filtered.length} matching leads
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs font-medium disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Previous
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs font-medium disabled:opacity-40 cursor-pointer"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Photo Gallery Lightbox Modal */}
      {photoModalLead && (() => {
        const modalPhotos = getLeadPhotos(photoModalLead.lead);
        const safeIdx = modalPhotos.length > 0 ? Math.min(photoModalLead.index, modalPhotos.length - 1) : 0;
        const currentPhoto = modalPhotos[safeIdx];
        if (!currentPhoto) return null;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-xs p-4"
            onClick={() => setPhotoModalLead(null)}
          >
            <div
              className="max-w-4xl w-full rounded-2xl border border-slate-800 bg-[#0F172A] text-white p-4 sm:p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-slate-400">
                    {photoModalLead.lead.category} · {shortSourceLabel(photoModalLead.lead)}
                  </p>
                  <h3 className="text-lg font-bold text-white">{photoModalLead.lead.businessName}</h3>
                </div>
                <div className="flex items-center gap-3">
                  {fetchingPhotosLeadId === photoModalLead.lead.id && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-blue-400">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading Google photos...
                    </span>
                  )}
                  <span className="text-xs font-mono tabular-nums text-slate-300">
                    {safeIdx + 1} / {modalPhotos.length} (max 10)
                  </span>
                  <button
                    type="button"
                    onClick={() => setPhotoModalLead(null)}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                    aria-label="Close photo viewer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="relative rounded-xl overflow-hidden bg-black/70 border border-slate-800 flex items-center justify-center h-[52vh] sm:h-[60vh]">
                <img
                  src={currentPhoto}
                  alt={`${photoModalLead.lead.businessName} photo ${safeIdx + 1}`}
                  referrerPolicy="no-referrer"
                  onError={() => markPhotoFailed(currentPhoto)}
                  className="max-h-full max-w-full object-contain"
                />
                {modalPhotos.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setPhotoModalLead((prev) =>
                          prev
                            ? { ...prev, index: (safeIdx - 1 + modalPhotos.length) % modalPhotos.length }
                            : null
                        )
                      }
                      className="absolute left-3 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/70 hover:bg-black/90 text-white cursor-pointer"
                      aria-label="Previous photo"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPhotoModalLead((prev) =>
                          prev ? { ...prev, index: (safeIdx + 1) % modalPhotos.length } : null
                        )
                      }
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/70 hover:bg-black/90 text-white cursor-pointer"
                      aria-label="Next photo"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </>
                )}
              </div>

              {modalPhotos.length > 1 && (
                <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
                  {modalPhotos.map((src, idx) => (
                    <button
                      key={`modal-thumb-${idx}`}
                      type="button"
                      onClick={() => setPhotoModalLead({ lead: photoModalLead.lead, index: idx })}
                      className={`w-full h-14 rounded-lg overflow-hidden border transition-all cursor-pointer ${
                        idx === safeIdx
                          ? 'border-blue-500 ring-2 ring-blue-500/50 opacity-100'
                          : 'border-slate-700 opacity-65 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={src}
                        alt={`${photoModalLead.lead.businessName} preview ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        onError={() => markPhotoFailed(src)}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Details Modal */}
      {selectedLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="max-w-lg w-full rounded-2xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500">{selectedLead.category} · {selectedLead.source}</p>
                <h3 className="text-xl font-bold text-slate-950 dark:text-white">{selectedLead.businessName}</h3>
              </div>
              <button onClick={() => setSelectedLead(null)} className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer">
                Close
              </button>
            </div>
            {(() => {
              const modalPhotos = getLeadPhotos(selectedLead).slice(0, 10);
              if (modalPhotos.length === 0) return null;
              return (
                <div className="grid grid-cols-3 gap-2">
                  {modalPhotos.map((src, idx) => (
                    <img
                      key={`${selectedLead.id}-photo-${idx}`}
                      src={src}
                      alt={`${selectedLead.businessName} photo ${idx + 1}`}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={() => markPhotoFailed(src)}
                      className="w-full h-24 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
                    />
                  ))}
                </div>
              );
            })()}
            <div className="text-sm space-y-2 text-slate-600 dark:text-slate-300">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">Verified Provider Facts</p>
              <p><strong>Address:</strong> {selectedLead.address || selectedLead.location || 'Not available'}</p>
              <p><strong>Website:</strong> {selectedLead.website || 'Not available'}</p>
              <p><strong>Phone:</strong> {selectedLead.publicPhone || 'Not available'}</p>
              <p><strong>Email:</strong> {selectedLead.publicEmail || 'Not available'}</p>
              <p>
                <strong>Rating &amp; Reviews:</strong>{' '}
                {selectedLead.rating != null ? `${selectedLead.rating.toFixed(1)} (${selectedLead.reviewCount ?? 0} reviews)` : 'Not available'}
              </p>
              {selectedLead.openingHours && selectedLead.openingHours.length > 0 && (
                <div>
                  <strong>Opening Hours:</strong>
                  <ul className="mt-1 text-xs space-y-0.5 text-slate-500 dark:text-slate-400">
                    {selectedLead.openingHours.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                </div>
              )}
              {selectedLead.latitude && selectedLead.longitude && (
                <p className="font-mono text-xs tabular-nums">
                  Coordinates: {selectedLead.latitude.toFixed(5)}, {selectedLead.longitude.toFixed(5)}
                </p>
              )}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
                <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">AI-Suggested Potential Opportunity</p>
                <p>{selectedLead.aiExplanation}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              {!selectedLead.isDemo && (
                <button
                  onClick={() => handleEnrichPlace(selectedLead)}
                  disabled={enrichingPlaceId === selectedLead.id}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {enrichingPlaceId === selectedLead.id ? 'Enriching...' : 'Enrich via Places API'}
                </button>
              )}
              <button
                onClick={() => setSelectedLead(null)}
                className="ml-auto px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}

export function HiringOpportunitiesView({
  onPitchOpportunity,
  onSwitchToAdminProviders,
}: {
  onPitchOpportunity: (target: { name: string; context: string; service?: string }) => void;
  onSwitchToAdminProviders?: () => void;
}) {
  const { firebaseUser, isAdmin } = useAuth();
  const { toast } = useToast();
  const [opportunityEngine, setOpportunityEngine] = useState<'hiring' | 'leadscout'>('hiring');
  const [keywords, setKeywords] = useState('Looking for a freelance video editor');
  const [location, setLocation] = useState('Jaipur, India');
  const [country, setCountry] = useState('India');
  const [demoMode, setDemoMode] = useState(false);
  const [filterClass, setFilterClass] = useState('All');
  const [loading, setLoading] = useState(false);
  const [opportunities, setOpportunities] = useState<HiringOpportunity[]>([]);
  const [providerAlerts, setProviderAlerts] = useState<
    Array<{ provider: string; configured: boolean; enabled: boolean; optional?: boolean; error?: string }>
  >([]);

  const presetKeywords = [
    'Looking for a freelance video editor',
    'Need a freelance web developer',
    'Hiring a graphic designer',
    'Looking for an SEO specialist',
    'Looking for a social media manager',
  ];

  const runSearch = async (e?: React.FormEvent, overrideKeywords?: string) => {
    if (e) e.preventDefault();
    const activeKeywords = overrideKeywords ?? keywords;
    if (overrideKeywords !== undefined) {
      setKeywords(overrideKeywords);
    }
    if (demoMode) {
      setOpportunities(DEMO_HIRING_OPPORTUNITIES);
      setProviderAlerts([]);
      toast('Loaded Sample Demo hiring opportunities', 'info');
      return;
    }

    setLoading(true);
    try {
      const data = await apiFetch<{
        opportunities: HiringOpportunity[];
        providers: Array<{
          provider: string;
          configured: boolean;
          enabled: boolean;
          optional?: boolean;
          error?: string;
        }>;
      }>('/api/discovery/opportunities', {
        method: 'POST',
        body: JSON.stringify({ keywords: activeKeywords, location, country, classifyWithAi: true }),
      });
      const returned = data.opportunities || [];
      setOpportunities(returned);
      setProviderAlerts(data.providers || []);
      const relevantCount = returned.filter((o) => o.aiClassification !== 'Irrelevant Content').length;
      if (relevantCount > 0) {
        if (filterClass === 'Irrelevant Content') setFilterClass('All');
        toast(`Detected ${relevantCount} hiring ${relevantCount === 1 ? 'opportunity' : 'opportunities'}`, 'success');
      } else if (returned.length > 0) {
        toast('Only non-hiring results matched', 'info', 'Try a role or service keyword like "gym trainer" or "gym social media manager".');
      } else {
        toast('No live listings returned', 'info', 'Try broader hiring keywords or switch to Sample Demo Mode.');
      }
    } catch (err) {
      toast('Opportunity search failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  };

  const safeOpId = (raw: string) =>
    raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 120) || `opp_${Date.now()}`;

  const handleSaveOpportunityToCrm = async (op: HiringOpportunity) => {
    if (!firebaseUser) return;
    const safePhoto = safeImageUrl(op.photoUrl);
    try {
      await addDoc(collection(db, 'crmPipelines'), {
        ownerId: firebaseUser.uid,
        leadId: safeOpId(op.id),
        businessName: (op.companyName || op.title).slice(0, 195),
        category: op.aiClassification.slice(0, 95),
        location: (op.location || 'Not stated').slice(0, 195),
        source: op.sourceName.slice(0, 75),
        ...(safePhoto ? { photoUrl: safePhoto.slice(0, 590) } : {}),
        status: 'Interested',
        estimatedValue: 20000,
        notes: op.originalText.slice(0, 800),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      toast('Saved opportunity to CRM', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'crmPipelines');
    }
  };

  const handleReportOpportunity = async (op: HiringOpportunity) => {
    if (!firebaseUser) return;
    try {
      await addDoc(collection(db, 'abuseReports'), {
        reporterId: firebaseUser.uid,
        targetType: 'opportunity',
        targetId: safeOpId(op.id),
        reason: 'Inaccurate or expired hiring listing',
        details: op.title.slice(0, 1400),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      toast('Reported listing for review', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'abuseReports');
    }
  };

  const relevantOpportunities = opportunities.filter((o) => o.aiClassification !== 'Irrelevant Content');
  const irrelevantCount = opportunities.length - relevantOpportunities.length;
  const classifications = [
    'All',
    'Freelance Project',
    'Contract Work',
    'Full-Time Job',
    'Part-Time Job',
    'Internship',
    'Agency Requirement',
    ...(irrelevantCount > 0 ? ['Irrelevant Content'] : []),
  ];
  const visible =
    filterClass === 'All'
      ? relevantOpportunities
      : opportunities.filter((o) => o.aiClassification === filterClass);

  const primaryProviderHealthy = providerAlerts.some(
    (p) => !p.optional && p.configured && p.enabled && !p.error
  );
  const visibleAlerts = providerAlerts.filter((p) => {
    if (!p.configured || p.error) {
      // Hide optional supplementary provider token/status noise when primary providers are working
      if (p.optional && (primaryProviderHealthy || opportunities.length > 0)) {
        return false;
      }
      return true;
    }
    return false;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-950 dark:text-white">
            Explicit Hiring Opportunity Detection
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Find people and companies explicitly seeking freelancers, classified by Gemini with source verification links.
          </p>
        </div>
        {opportunityEngine === 'hiring' && (
          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] text-xs font-medium cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={demoMode}
              onChange={(e) => {
                const next = e.target.checked;
                setDemoMode(next);
                setOpportunities(next ? DEMO_HIRING_OPPORTUNITIES : []);
                setProviderAlerts([]);
              }}
              className="rounded"
            />
            Sample Demo Mode
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setOpportunityEngine('hiring')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            opportunityEngine === 'hiring'
              ? 'bg-white dark:bg-[#070C17] text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Hiring Post Detector
        </button>
        <button
          type="button"
          onClick={() => setOpportunityEngine('leadscout')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            opportunityEngine === 'leadscout'
              ? 'bg-white dark:bg-[#070C17] text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          LeadScout Agent (Hinglish)
        </button>
      </div>

      {opportunityEngine === 'leadscout' ? (
        <LeadScoutApp embedded />
      ) : (
        <>
      <form onSubmit={runSearch} className="rounded-2xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Hiring Intent Keywords</label>
            <input
              required
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
            />
          </div>
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Location</label>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
            />
          </div>
          <div className="md:col-span-3 flex items-end">
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2 px-4 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {loading ? 'Scanning & Classifying...' : demoMode ? 'Load Sample Posts' : 'Detect Hiring Posts'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Quick intents:</span>
          {presetKeywords.map((kw) => (
            <button
              key={kw}
              type="button"
              onClick={() => setKeywords(kw)}
              className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              {kw}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto">
          {classifications.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setFilterClass(c)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                filterClass === c ? 'bg-white dark:bg-[#070C17] text-slate-900 dark:text-white' : 'text-slate-500'
              }`}
            >
              {c === 'Irrelevant Content' ? `Filtered Out (${irrelevantCount})` : c}
            </button>
          ))}
        </div>
      </form>

      {visibleAlerts.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-2">
          {visibleAlerts.map((p) => (
            <div key={p.provider} className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
              <span><strong>{p.provider}:</strong> {p.error || 'Provider not configured.'}</span>
              <div className="flex items-center gap-3">
                {isAdmin && onSwitchToAdminProviders && (
                  <button onClick={onSwitchToAdminProviders} className="font-semibold underline cursor-pointer">
                    Admin Provider Setup
                  </button>
                )}
                <button
                  onClick={() => {
                    setDemoMode(true);
                    setOpportunities(DEMO_HIRING_OPPORTUNITIES);
                    setProviderAlerts([]);
                  }}
                  className="font-semibold underline cursor-pointer"
                >
                  Use Sample Demo Data
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#10182B] p-10 text-center space-y-3">
          <Briefcase className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            {opportunities.length > 0 && irrelevantCount > 0 && filterClass === 'All'
              ? `No Explicit Hiring Posts Found (${irrelevantCount} Non-Hiring ${irrelevantCount === 1 ? 'Result' : 'Results'} Filtered Out)`
              : 'No Hiring Posts Loaded'}
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
            {opportunities.length > 0 && irrelevantCount > 0 && filterClass === 'All'
              ? `Results returned for "${keywords}" were promotional or non-hiring pages. Try specifying the role or freelance service you want to offer.`
              : 'Run a search above or toggle Sample Demo Mode to inspect AI hiring classification.'}
          </p>
          {opportunities.length > 0 && irrelevantCount > 0 && filterClass === 'All' && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {keywords.trim() && (
                <button
                  type="button"
                  onClick={() => runSearch(undefined, `${keywords.trim()} social media manager`)}
                  className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Search &ldquo;{keywords.trim()} social media manager&rdquo;
                </button>
              )}
              <button
                type="button"
                onClick={() => setFilterClass('Irrelevant Content')}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Show {irrelevantCount} Filtered Result{irrelevantCount === 1 ? '' : 's'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((op) => (
            <article key={op.id} className="rounded-2xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div>
                  <span className="font-semibold text-violet-600 dark:text-violet-400">{op.aiClassification}</span>
                  <span className="mx-2">·</span>
                  <span className="font-mono tabular-nums">AI Confidence {op.confidenceScore}%</span>
                  {op.isDemo && <span className="ml-2">· Sample Demo</span>}
                </div>
                <span>Source: {op.sourceName} {op.publishedAt ? `· ${op.publishedAt}` : ''}</span>
              </div>

              <div className="mt-2 flex items-start gap-3">
                {(() => {
                  const opPhoto = safeImageUrl(op.photoUrl);
                  return opPhoto ? (
                    <img
                      src={opPhoto}
                      alt={op.companyName || op.title}
                      loading="lazy"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className="w-11 h-11 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
                    />
                  ) : null;
                })()}
                <div className="min-w-0">
                  <h3 className="text-lg font-bold text-slate-950 dark:text-white">{op.title}</h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                    {op.companyName || 'Company not stated'} · {op.location || 'Location not specified'}
                    {op.workMode ? ` · ${op.workMode}` : ''}
                    {op.budget ? ` · Budget: ${op.budget}` : ''}
                    {op.deadline ? ` · Deadline: ${op.deadline}` : ''}
                  </p>
                </div>
              </div>

              <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-[#070C17] p-3.5 rounded-xl border border-slate-100 dark:border-slate-800">
                {op.originalText}
              </p>

              {op.skillsRequired.length > 0 && (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  Skills extracted: {op.skillsRequired.join(' · ')}
                </p>
              )}

              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                <button
                  onClick={() =>
                    onPitchOpportunity({
                      name: op.companyName || op.title,
                      context: `Hiring post (${op.aiClassification}): ${op.originalText}`,
                      service: op.requiredService || keywords,
                    })
                  }
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Generate Pitch
                </button>
                <button
                  onClick={() => handleSaveOpportunityToCrm(op)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Add to CRM
                </button>
                {(() => {
                  const opHref = safeHttpUrl(op.sourceUrl);
                  return opHref ? (
                    <a
                      href={opHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Original Listing <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  ) : null;
                })()}
                <button
                  onClick={() => handleReportOpportunity(op)}
                  className="ml-auto p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                  title="Report inaccurate opportunity"
                >
                  <Flag className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
        </>
      )}
    </div>
  );
}
