import type {
  LeadConfidence,
  LeadScoutLead,
  WebsiteCheckResult,
} from '../../src/types/leadscout.ts';
import { analyzeWebsiteWithCredits } from './websiteAnalyzer.ts';

export function getAnalyzeTopNConfig(): number {
  const raw = Number(process.env.ANALYZE_TOP_N);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 25) {
    return Math.floor(raw);
  }
  return 10;
}

function isDemoDomain(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const withProto = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
    const host = new URL(withProto).hostname.toLowerCase();
    return (
      host === 'example.com' ||
      host.endsWith('.example') ||
      host.endsWith('.example.com') ||
      host.endsWith('.example.in')
    );
  } catch {
    return false;
  }
}

function buildDemoWebsiteCheck(lead: LeadScoutLead): WebsiteCheckResult {
  const url = lead.website || '';
  const hasHttps = url.toLowerCase().startsWith('https://');
  const slug = lead.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18) || 'localbiz';

  if (!hasHttps) {
    return {
      checked: true,
      url,
      reachable: true,
      hasHttps: false,
      hasMobileViewport: false,
      hasContactOrBookingForm: false,
      hasSocialLinks: false,
      approxResponseTimeMs: 3180,
      title: lead.name,
    };
  }

  return {
    checked: true,
    url,
    reachable: true,
    hasHttps: true,
    hasMobileViewport: true,
    hasContactOrBookingForm: true,
    hasSocialLinks: true,
    instagramUrl: `https://instagram.com/${slug}`,
    approxResponseTimeMs: 1240,
    title: `${lead.name} | ${lead.city}`,
  };
}

function buildSkippedWebsiteCheck(lead: LeadScoutLead, reason: string): WebsiteCheckResult {
  const url = lead.website?.trim();
  return {
    checked: false,
    ...(url ? { url } : {}),
    reachable: false,
    hasHttps: Boolean(url && url.toLowerCase().startsWith('https://')),
    hasMobileViewport: false,
    hasContactOrBookingForm: false,
    hasSocialLinks: false,
    error: reason,
  };
}

function computePhaseCConfidence(
  lead: LeadScoutLead,
  check: WebsiteCheckResult
): LeadConfidence {
  const hasPhone = Boolean(lead.phoneRaw && lead.phoneRaw.trim());
  if (check.checked && !check.reachable) {
    return 'low';
  }
  if (check.checked && check.reachable && hasPhone) {
    return 'high';
  }
  if (hasPhone) {
    return 'medium';
  }
  return 'low';
}

export async function analyzeSingleLeadWebsite(
  lead: LeadScoutLead
): Promise<{ lead: LeadScoutLead; creditsUsed: number }> {
  if (!lead.website || !lead.website.trim()) {
    const check = buildSkippedWebsiteCheck(lead, 'No website URL listed');
    return {
      lead: {
        ...lead,
        websiteCheck: check,
      },
      creditsUsed: 0,
    };
  }

  if (lead.isDemo || isDemoDomain(lead.website)) {
    const check = buildDemoWebsiteCheck(lead);
    return {
      lead: {
        ...lead,
        websiteCheck: check,
        confidence: computePhaseCConfidence(lead, check),
      },
      creditsUsed: 0,
    };
  }

  try {
    const { check, creditsUsed } = await analyzeWebsiteWithCredits(lead.website);
    const socialEntries = Object.values(check.socialLinks || {}).filter(Boolean);
    const websiteCheck: WebsiteCheckResult = {
      checked: check.checked,
      url: lead.website,
      reachable: check.reachable,
      hasHttps: check.https,
      hasMobileViewport: check.mobileFriendly,
      hasContactOrBookingForm: check.hasContactForm || check.hasBooking,
      hasSocialLinks: socialEntries.length > 0,
      ...(check.socialLinks?.instagram ? { instagramUrl: check.socialLinks.instagram } : {}),
      ...(typeof check.loadTimeMs === 'number' ? { approxResponseTimeMs: check.loadTimeMs } : {}),
      ...(check.title ? { title: check.title } : {}),
      ...(check.imageUrl ? { imageUrl: check.imageUrl } : {}),
      ...(check.error ? { error: check.error } : {}),
    };

    const resolvedPhotoUrl = lead.photoUrl || check.imageUrl;
    const resolvedPhotos =
      lead.photos && lead.photos.length > 0
        ? lead.photos
        : check.imageUrl
          ? [check.imageUrl]
          : undefined;

    return {
      lead: {
        ...lead,
        ...(resolvedPhotoUrl ? { photoUrl: resolvedPhotoUrl } : {}),
        ...(resolvedPhotos ? { photos: resolvedPhotos } : {}),
        websiteCheck,
        confidence: computePhaseCConfidence(lead, websiteCheck),
      },
      creditsUsed,
    };
  } catch (err) {
    const websiteCheck: WebsiteCheckResult = {
      checked: true,
      url: lead.website,
      reachable: false,
      hasHttps: lead.website.toLowerCase().startsWith('https://'),
      hasMobileViewport: false,
      hasContactOrBookingForm: false,
      hasSocialLinks: false,
      error: err instanceof Error ? err.message : 'Website check failed',
    };
    return {
      lead: {
        ...lead,
        websiteCheck,
        confidence: 'low',
      },
      creditsUsed: 0,
    };
  }
}

export interface AnalyzeWebsitesBatchResult {
  leads: LeadScoutLead[];
  analyzedCount: number;
  creditsUsed: number;
}

export async function analyzeLeadScoutWebsites(
  leads: LeadScoutLead[],
  options: {
    topN?: number;
    onStart?: (event: { index: number; total: number; name: string }) => void;
    onProgress?: (event: {
      index: number;
      total: number;
      name: string;
      lead: LeadScoutLead;
      creditsUsed: number;
    }) => void;
  } = {}
): Promise<AnalyzeWebsitesBatchResult> {
  const limit = Math.max(1, Math.min(25, options.topN ?? getAnalyzeTopNConfig()));
  const candidatesWithWebsite = leads.filter((l) => Boolean(l.website && l.website.trim()));
  const selectedIds = new Set(candidatesWithWebsite.slice(0, limit).map((l) => l.id));

  const updatedById = new Map<string, LeadScoutLead>();
  const toAnalyze: LeadScoutLead[] = [];

  for (const lead of leads) {
    if (selectedIds.has(lead.id)) {
      toAnalyze.push(lead);
    } else if (!lead.website || !lead.website.trim()) {
      updatedById.set(lead.id, {
        ...lead,
        websiteCheck: buildSkippedWebsiteCheck(lead, 'No website URL listed'),
      });
    } else {
      updatedById.set(lead.id, {
        ...lead,
        websiteCheck: buildSkippedWebsiteCheck(
          lead,
          `Skipped (outside top ${limit} websites)`
        ),
      });
    }
  }

  let cursor = 0;
  let started = 0;
  let completed = 0;
  let totalCredits = 0;
  const total = toAnalyze.length;
  const concurrency = Math.min(5, Math.max(1, total));

  async function worker(): Promise<void> {
    while (true) {
      const idx = cursor++;
      if (idx >= toAnalyze.length) return;
      const target = toAnalyze[idx];
      const startIndex = ++started;
      options.onStart?.({
        index: startIndex,
        total,
        name: target.name,
      });
      const { lead: updatedLead, creditsUsed } = await analyzeSingleLeadWebsite(target);
      totalCredits += creditsUsed;
      completed += 1;
      updatedById.set(target.id, updatedLead);
      options.onProgress?.({
        index: completed,
        total,
        name: target.name,
        lead: updatedLead,
        creditsUsed,
      });
    }
  }

  if (total > 0) {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }

  const orderedLeads = leads.map((l) => updatedById.get(l.id) || l);
  return {
    leads: orderedLeads,
    analyzedCount: total,
    creditsUsed: totalCredits,
  };
}
