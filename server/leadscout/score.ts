import { GoogleGenAI, Type } from '@google/genai';
import { isProviderConfigured, isProviderEnabled, recordProviderUsage } from '../providers/types.ts';
import type {
  Confidence,
  RawMapLead,
  ScoreBreakdownItem,
  ScoredLead,
  ScoringRuleDoc,
  ServiceKey,
  WebsiteCheck,
} from './types.ts';

export const SCORING_RULES: Record<'website_seo' | 'video_social', ScoringRuleDoc[]> = {
  website_seo: [
    {
      id: 'ws_site',
      label: 'No website or website gaps',
      maxPoints: 40,
      condition: 'No website (40 pts), or Not HTTPS (10) + Not mobile-friendly (15) + No contact form (8) + No booking (7)',
    },
    {
      id: 'ws_speed',
      label: 'Slow site response',
      maxPoints: 10,
      condition: 'Approx. response >3000ms (10 pts) or >1500ms (5 pts)',
    },
    {
      id: 'ws_social',
      label: 'Weak social presence',
      maxPoints: 15,
      condition: 'No Instagram, Facebook, YouTube, or LinkedIn links detected on checked site',
    },
    {
      id: 'ws_rating',
      label: 'Improvable reputation (3.8–4.4 rating)',
      maxPoints: 10,
      condition: 'Established rating between 3.8 and 4.4 with at least 20 reviews',
    },
    {
      id: 'ws_reviews',
      label: 'Active customer base (>100 reviews)',
      maxPoints: 10,
      condition: 'More than 100 Google Maps reviews shows real revenue potential',
    },
    {
      id: 'ws_phone',
      label: 'Direct phone number listed',
      maxPoints: 10,
      condition: 'Public phone number available for outreach',
    },
    {
      id: 'ws_title',
      label: 'Missing or generic page title',
      maxPoints: 5,
      condition: 'Website is reachable but has an empty or generic <title> tag',
    },
  ],
  video_social: [
    {
      id: 'vs_social',
      label: 'Missing Instagram / YouTube',
      maxPoints: 40,
      condition: 'Neither Instagram nor YouTube found (40 pts), or only one present (20 pts)',
    },
    {
      id: 'vs_booking',
      label: 'No booking or contact flow',
      maxPoints: 10,
      condition: 'No contact form or booking CTA detected to convert social traffic',
    },
    {
      id: 'vs_reviews',
      label: 'Real audience (>100 reviews)',
      maxPoints: 20,
      condition: 'More than 100 Google Maps reviews indicates strong footfall worth promoting',
    },
    {
      id: 'vs_rating',
      label: 'Strong rating (4.0+)',
      maxPoints: 10,
      condition: 'Rating 4.0 or higher means happy customers ready for Reels/video campaigns',
    },
    {
      id: 'vs_phone',
      label: 'Direct phone number listed',
      maxPoints: 10,
      condition: 'Public phone number available for outreach',
    },
    {
      id: 'vs_website',
      label: 'Website conversion gap',
      maxPoints: 10,
      condition: 'Missing website, non-mobile site, or slow response time',
    },
  ],
};

function computeConfidence(lead: RawMapLead, check: WebsiteCheck): Confidence {
  const hasPhone = Boolean(lead.phone && lead.phone.trim());
  const hasWebsite = Boolean(lead.website && lead.website.trim());

  if (check.checked && check.reachable && hasPhone) {
    return 'high';
  }
  if (!hasPhone && (!hasWebsite || (check.checked && !check.reachable))) {
    return 'low';
  }
  if (!hasPhone && !check.checked) {
    return 'low';
  }
  return 'medium';
}

export function scoreLead(
  lead: RawMapLead,
  check: WebsiteCheck,
  service: ServiceKey
): Omit<ScoredLead, 'explanation' | 'message'> {
  const breakdown: ScoreBreakdownItem[] = [];
  const hasWebsite = Boolean(lead.website && lead.website.trim());
  const hasPhone = Boolean(lead.phone && lead.phone.trim());
  const rating = typeof lead.rating === 'number' ? lead.rating : undefined;
  const reviews = typeof lead.reviews === 'number' ? lead.reviews : 0;

  if (service === 'website' || service === 'seo') {
    if (!hasWebsite) {
      breakdown.push({ label: 'No website listed on Google Maps', points: 40, max: 40 });
    } else if (check.checked && !check.reachable) {
      breakdown.push({ label: 'Website unreachable or timed out', points: 32, max: 40 });
    } else if (check.checked && check.reachable) {
      let sitePoints = 0;
      const missing: string[] = [];
      if (!check.https) {
        sitePoints += 10;
        missing.push('No HTTPS');
      }
      if (!check.mobileFriendly) {
        sitePoints += 15;
        missing.push('Not mobile-friendly');
      }
      if (!check.hasContactForm) {
        sitePoints += 8;
        missing.push('No contact form');
      }
      if (!check.hasBooking) {
        sitePoints += 7;
        missing.push('No booking flow');
      }
      const capped = Math.min(40, sitePoints);
      breakdown.push({
        label: missing.length > 0 ? `Website gaps (${missing.join(', ')})` : 'Website basics look solid',
        points: capped,
        max: 40,
      });
    } else {
      breakdown.push({ label: 'Website not audited yet', points: 0, max: 40 });
    }

    if (check.checked && check.reachable && typeof check.loadTimeMs === 'number') {
      if (check.loadTimeMs > 3000) {
        breakdown.push({ label: `Slow response (${check.loadTimeMs}ms)`, points: 10, max: 10 });
      } else if (check.loadTimeMs > 1500) {
        breakdown.push({ label: `Medium response (${check.loadTimeMs}ms)`, points: 5, max: 10 });
      }
    }

    const socialCount = Object.values(check.socialLinks || {}).filter(Boolean).length;
    if (check.checked && check.reachable && socialCount === 0) {
      breakdown.push({ label: 'No social links detected on site', points: 15, max: 15 });
    }

    if (rating !== undefined && rating >= 3.8 && rating <= 4.4 && reviews >= 20) {
      breakdown.push({ label: `Improvable rating (${rating.toFixed(1)} stars, ${reviews} reviews)`, points: 10, max: 10 });
    }

    if (reviews > 100) {
      breakdown.push({ label: `Established customer base (${reviews} reviews)`, points: 10, max: 10 });
    }

    if (hasPhone) {
      breakdown.push({ label: 'Direct phone number available', points: 10, max: 10 });
    }

    if (
      hasWebsite &&
      check.checked &&
      check.reachable &&
      (!check.title || check.title.trim().length < 4 || /^(home|welcome|index)$/i.test(check.title.trim()))
    ) {
      breakdown.push({ label: 'Website missing descriptive page title', points: 5, max: 5 });
    }
  } else {
    // video_editing / social_media
    const hasInstagram = Boolean(check.socialLinks?.instagram);
    const hasYoutube = Boolean(check.socialLinks?.youtube);

    if (!hasWebsite) {
      breakdown.push({ label: 'No website found to surface Instagram/YouTube', points: 30, max: 40 });
    } else if (check.checked && check.reachable) {
      if (!hasInstagram && !hasYoutube) {
        breakdown.push({ label: 'No Instagram or YouTube link found on site', points: 40, max: 40 });
      } else if (!hasInstagram || !hasYoutube) {
        breakdown.push({
          label: hasInstagram ? 'Instagram found, missing YouTube presence' : 'YouTube found, missing Instagram link',
          points: 20,
          max: 40,
        });
      }
    }

    if (!hasWebsite || (check.checked && !check.hasBooking && !check.hasContactForm)) {
      breakdown.push({ label: 'No online booking or contact funnel', points: 10, max: 10 });
    }

    if (reviews > 100) {
      breakdown.push({ label: `Strong audience (${reviews} reviews)`, points: 20, max: 20 });
    }

    if (rating !== undefined && rating >= 4.0) {
      breakdown.push({ label: `High rating worth promoting (${rating.toFixed(1)} stars)`, points: 10, max: 10 });
    }

    if (hasPhone) {
      breakdown.push({ label: 'Direct phone number available', points: 10, max: 10 });
    }

    if (!hasWebsite || (check.checked && (!check.mobileFriendly || !check.reachable || (check.loadTimeMs ?? 0) > 2500))) {
      breakdown.push({ label: 'Weak or missing landing destination for Reels/ads', points: 10, max: 10 });
    }
  }

  const rawScore = breakdown.reduce((sum, item) => sum + item.points, 0);
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const confidence = computeConfidence(lead, check);

  return {
    id: lead.id,
    name: lead.name,
    category: lead.category,
    address: lead.address,
    phone: lead.phone,
    whatsappNumber: lead.whatsappNumber,
    website: lead.website,
    mapsUrl: lead.mapsUrl,
    rating: lead.rating,
    reviews: lead.reviews,
    check,
    score,
    breakdown,
    confidence,
    status: 'new',
    ...(lead.isDemo ? { isDemo: true } : {}),
  };
}

export function buildFallbackExplanation(lead: ScoredLead, service: ServiceKey): string {
  const reviewsText =
    typeof lead.reviews === 'number' && lead.reviews > 0
      ? `${lead.reviews} Google reviews${lead.rating ? ` (${lead.rating.toFixed(1)}★)` : ''}`
      : 'a Google Maps listing';

  if (!lead.website) {
    return `${lead.name} has ${reviewsText} but no website listed on Google Maps. Offering a fast mobile-first ${service.replace('_', ' ')} setup is an immediate win${lead.whatsappNumber ? ' and they have a WhatsApp-ready number' : ''}.`;
  }
  if (!lead.check.checked) {
    return `${lead.name} has ${reviewsText} and a listed website that was not inspected in this batch. Review their site manually before pitching ${service.replace('_', ' ')}.`;
  }
  if (!lead.check.reachable) {
    return `${lead.name} has ${reviewsText}, but their listed website could not be reached (${lead.check.error || 'connection error'}). A working landing page would prevent lost local customers.`;
  }

  const gaps: string[] = [];
  if (!lead.check.https) gaps.push('no HTTPS');
  if (!lead.check.mobileFriendly) gaps.push('poor mobile setup');
  if (!lead.check.hasContactForm) gaps.push('no contact form');
  if (!lead.check.hasBooking) gaps.push('no booking option');
  if (!lead.check.socialLinks.instagram && (service === 'social_media' || service === 'video_editing')) {
    gaps.push('no visible Instagram link');
  }

  if (gaps.length === 0) {
    return `${lead.name} (${reviewsText}) already covers the technical basics cleanly. Any pitch should focus on higher-tier conversion or content growth rather than basic fixes.`;
  }

  return `${lead.name} has ${reviewsText}, showing real local demand, while their site currently has ${gaps.slice(0, 3).join(', ')}. Fixing these gaps gives them a clear return on ${service.replace('_', ' ')}.`;
}

export async function generateExplanations(
  leads: ScoredLead[],
  service: ServiceKey
): Promise<ScoredLead[]> {
  if (leads.length === 0) return leads;

  const fallbackAll = () =>
    leads.map((lead) => ({
      ...lead,
      explanation: buildFallbackExplanation(lead, service),
    }));

  if (!isProviderConfigured('gemini') || !isProviderEnabled('gemini')) {
    return fallbackAll();
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return fallbackAll();
  }

  const targetLeads = leads.slice(0, 15);
  const compactFacts = targetLeads.map((l) => ({
    id: l.id,
    name: l.name,
    category: l.category || 'Business',
    rating: l.rating ?? null,
    reviews: l.reviews ?? 0,
    hasWebsite: Boolean(l.website),
    websiteChecked: l.check.checked,
    reachable: l.check.reachable,
    https: l.check.https,
    mobileFriendly: l.check.mobileFriendly,
    hasContactForm: l.check.hasContactForm,
    hasBooking: l.check.hasBooking,
    instagram: Boolean(l.check.socialLinks.instagram),
    youtube: Boolean(l.check.socialLinks.youtube),
    loadTimeMs: l.check.loadTimeMs ?? null,
    error: l.check.error || null,
    score: l.score,
    topSignals: l.breakdown.map((b) => `${b.label} (${b.points}/${b.max})`),
  }));

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const prompt = `You are writing short, factual sales opportunity notes for an Indian freelancer offering "${service.replace('_', ' ')}" services.
For each lead below, write a concise 2 to 3 line explanation (max 45 words) of WHY this business is or isn't a good sales opportunity based ONLY on the facts supplied.
CRITICAL RULES:
- Never invent traffic numbers, revenue, ad spend, or unverified claims.
- If websiteChecked is false and hasWebsite is true, explicitly state that the website wasn't checked yet.
- If websiteChecked is true and reachable is false, mention the site wasn't reachable.
- Return a JSON array of { "id": string, "explanation": string }.

Leads:
${JSON.stringify(compactFacts)}`;

    const response = await Promise.race([
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                explanation: { type: Type.STRING },
              },
            },
          },
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Gemini explanation batch timeout')), 25000)
      ),
    ]);

    recordProviderUsage('gemini', true, 1, undefined, { endpoint: 'leadscout_explanations' });
    const parsed = JSON.parse((response.text ?? '[]').trim()) as Array<{
      id?: string;
      explanation?: string;
    }>;

    const byId = new Map<string, string>();
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item?.id && typeof item.explanation === 'string' && item.explanation.trim().length > 10) {
          byId.set(item.id, item.explanation.trim().slice(0, 320));
        }
      }
    }

    return leads.map((lead) => ({
      ...lead,
      explanation: byId.get(lead.id) || buildFallbackExplanation(lead, service),
    }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Explanation batch failed';
    recordProviderUsage('gemini', false, 0, msg, { endpoint: 'leadscout_explanations' });
    return fallbackAll();
  }
}
