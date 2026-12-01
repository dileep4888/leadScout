import { Type } from '@google/genai';
import type {
  LeadConfidence,
  LeadScoutLead,
  LeadScoutService,
  ScoreBreakdownItem,
} from '../../src/types/leadscout.ts';
import {
  callGeminiWithFallback,
  fastThinkingConfig,
  safeParseGeminiJson,
  sanitizeGeminiError,
} from '../ai.ts';
import {
  isProviderConfigured,
  isProviderEnabled,
  recordProviderUsage,
} from '../providers/types.ts';

export interface ScoringRuleDefinition {
  ruleId: string;
  label: string;
  maxPoints: number;
  condition: string;
}

export type ScoringProfileKey = 'website_seo' | 'social_video';

/**
 * Single source of truth for LeadScout opportunity scoring rules (0 to 100 per profile).
 */
export const LEADSCOUT_SCORING_RULES: Record<ScoringProfileKey, ScoringRuleDefinition[]> = {
  website_seo: [
    {
      ruleId: 'ws_website_gap',
      label: 'No website or technical site gaps',
      maxPoints: 50,
      condition:
        'No website (+50) or unreachable (+40); or reachable gaps: No HTTPS (+15) + No mobile viewport (+15) + No contact/booking form (+10) + Slow approx. speed (+10 >2500ms / +5 >1500ms)',
    },
    {
      ruleId: 'ws_weak_social',
      label: 'Missing social links on website',
      maxPoints: 15,
      condition: 'Checked site has no social links (+15) or no website (+10)',
    },
    {
      ruleId: 'ws_local_demand',
      label: 'Active local customer base',
      maxPoints: 20,
      condition: '100+ Google reviews (+20), 30–99 reviews (+14), or 10–29 reviews (+8)',
    },
    {
      ruleId: 'ws_rating_upside',
      label: 'Strong or improvable Maps rating',
      maxPoints: 10,
      condition: 'Rating 3.7–4.4 (+10) or 4.5+ (+6) indicating strong local reputation',
    },
    {
      ruleId: 'ws_direct_phone',
      label: 'Direct phone number listed',
      maxPoints: 5,
      condition: 'Public phone number listed on Maps for outreach (+5)',
    },
  ],
  social_video: [
    {
      ruleId: 'sv_missing_social',
      label: 'Weak or missing social links',
      maxPoints: 35,
      condition: 'Checked site has no social links (+35) or no website to surface social channels (+25)',
    },
    {
      ruleId: 'sv_no_instagram',
      label: 'No Instagram profile linked',
      maxPoints: 15,
      condition: 'Checked website is missing a linked Instagram account (+15)',
    },
    {
      ruleId: 'sv_no_funnel',
      label: 'No enquiry or booking funnel',
      maxPoints: 15,
      condition: 'No website or checked site has no contact/booking form (+15)',
    },
    {
      ruleId: 'sv_audience_demand',
      label: 'Strong local audience worth promoting',
      maxPoints: 20,
      condition: 'Rating >=4.0 with 30+ reviews (+20) or 15+ reviews (+10)',
    },
    {
      ruleId: 'sv_landing_gap',
      label: 'Weak mobile/landing experience',
      maxPoints: 10,
      condition: 'Checked site is unreachable, not mobile-friendly, or >2500ms approx. (+10)',
    },
    {
      ruleId: 'sv_direct_phone',
      label: 'Direct phone number listed',
      maxPoints: 5,
      condition: 'Public phone number listed on Maps for outreach (+5)',
    },
  ],
};

export function getScoringProfileKey(service: LeadScoutService): ScoringProfileKey {
  return service === 'Social media' || service === 'Video editing'
    ? 'social_video'
    : 'website_seo';
}

export function computeLeadConfidence(lead: LeadScoutLead): LeadConfidence {
  const hasPhone = Boolean(lead.phoneRaw && lead.phoneRaw.trim());
  const check = lead.websiteCheck;

  if (check?.checked && !check.reachable) {
    return 'low';
  }
  if (check?.checked && check.reachable && hasPhone) {
    return 'high';
  }
  if (hasPhone) {
    return 'medium';
  }
  return 'low';
}

export function scoreSingleLead(
  lead: LeadScoutLead,
  service: LeadScoutService
): LeadScoutLead {
  const profile = getScoringProfileKey(service);
  const rulesById = new Map(
    LEADSCOUT_SCORING_RULES[profile].map((r) => [r.ruleId, r])
  );
  const breakdown: ScoreBreakdownItem[] = [];
  const check = lead.websiteCheck;
  const hasWebsite = Boolean(lead.website && lead.website.trim());
  const hasPhone = Boolean(lead.phoneRaw && lead.phoneRaw.trim());
  const rating = typeof lead.rating === 'number' ? lead.rating : undefined;
  const reviews = typeof lead.reviews === 'number' ? lead.reviews : 0;

  const pushRule = (ruleId: string, points: number, reason: string) => {
    const def = rulesById.get(ruleId);
    if (!def || points <= 0) return;
    breakdown.push({
      ruleId: def.ruleId,
      label: def.label,
      points: Math.min(def.maxPoints, points),
      maxPoints: def.maxPoints,
      max: def.maxPoints,
      reason,
    });
  };

  if (profile === 'website_seo') {
    if (!hasWebsite) {
      pushRule('ws_website_gap', 50, 'No website listed on Google Maps.');
      pushRule('ws_weak_social', 10, 'No website to surface social or enquiry channels.');
    } else if (check?.checked && !check.reachable) {
      pushRule(
        'ws_website_gap',
        40,
        check.error || 'Listed website could not be reached during check.'
      );
    } else if (!check?.checked) {
      pushRule('ws_website_gap', 18, 'Website listed on Maps (not yet audited).');
    } else {
      let gapPoints = 0;
      const gapReasons: string[] = [];
      if (!check.hasHttps) {
        gapPoints += 15;
        gapReasons.push('no HTTPS');
      }
      if (!check.hasMobileViewport) {
        gapPoints += 15;
        gapReasons.push('no mobile viewport');
      }
      if (!check.hasContactOrBookingForm) {
        gapPoints += 10;
        gapReasons.push('no contact/booking form');
      }
      if (typeof check.approxResponseTimeMs === 'number') {
        if (check.approxResponseTimeMs > 2500) {
          gapPoints += 10;
          gapReasons.push(`slow approx. response (${check.approxResponseTimeMs}ms)`);
        } else if (check.approxResponseTimeMs > 1500) {
          gapPoints += 5;
          gapReasons.push(`moderate approx. response (${check.approxResponseTimeMs}ms)`);
        }
      }
      if (gapPoints > 0) {
        pushRule(
          'ws_website_gap',
          Math.min(50, gapPoints),
          `Website gaps detected: ${gapReasons.join(', ')}.`
        );
      }
      if (!check.hasSocialLinks) {
        pushRule('ws_weak_social', 15, 'No social links detected on checked website.');
      }
    }

    if (reviews >= 100) {
      pushRule(
        'ws_local_demand',
        20,
        `Strong local demand (${reviews} Google reviews).`
      );
    } else if (reviews >= 30) {
      pushRule(
        'ws_local_demand',
        14,
        `Growing local demand (${reviews} Google reviews).`
      );
    } else if (reviews >= 10) {
      pushRule(
        'ws_local_demand',
        8,
        `Early local traction (${reviews} Google reviews).`
      );
    }

    if (rating !== undefined && rating >= 3.7 && rating <= 4.4) {
      pushRule(
        'ws_rating_upside',
        10,
        `${rating.toFixed(1)}★ rating leaves clear conversion & trust upside.`
      );
    } else if (rating !== undefined && rating >= 4.5) {
      pushRule(
        'ws_rating_upside',
        6,
        `${rating.toFixed(1)}★ reputation worth turning into direct website bookings.`
      );
    }

    if (hasPhone) {
      pushRule(
        'ws_direct_phone',
        5,
        lead.isMobile
          ? 'WhatsApp-ready mobile number listed.'
          : 'Public phone number listed.'
      );
    }
  } else {
    // social_video
    if (!hasWebsite) {
      pushRule(
        'sv_missing_social',
        25,
        'No website listed to surface Instagram or video channels.'
      );
    } else if (check?.checked && check.reachable && !check.hasSocialLinks) {
      pushRule('sv_missing_social', 35, 'No social media links detected on checked website.');
    } else if (!check?.checked) {
      pushRule('sv_missing_social', 15, 'Website not audited yet for social links.');
    }

    if (check?.checked && check.reachable && !check.instagramUrl) {
      pushRule('sv_no_instagram', 15, 'No Instagram profile link found on website.');
    }

    if (!hasWebsite || (check?.checked && !check.hasContactOrBookingForm)) {
      pushRule(
        'sv_no_funnel',
        15,
        'No online contact or booking funnel to convert Reels/social traffic.'
      );
    }

    if (rating !== undefined && rating >= 4.0 && reviews >= 30) {
      pushRule(
        'sv_audience_demand',
        20,
        `${rating.toFixed(1)}★ across ${reviews} reviews indicates strong footfall for Reels/social campaigns.`
      );
    } else if (reviews >= 15) {
      pushRule(
        'sv_audience_demand',
        10,
        `${reviews} Google reviews shows an established local customer base.`
      );
    }

    if (
      check?.checked &&
      (!check.reachable ||
        !check.hasMobileViewport ||
        (typeof check.approxResponseTimeMs === 'number' && check.approxResponseTimeMs > 2500))
    ) {
      pushRule(
        'sv_landing_gap',
        10,
        'Landing experience from social links is unreachable, slow, or not mobile-friendly.'
      );
    }

    if (hasPhone) {
      pushRule(
        'sv_direct_phone',
        5,
        lead.isMobile
          ? 'WhatsApp-ready mobile number listed.'
          : 'Public phone number listed.'
      );
    }
  }

  const totalPoints = breakdown.reduce((sum, item) => sum + item.points, 0);
  const opportunityScore = Math.max(0, Math.min(100, Math.round(totalPoints)));
  const confidence = computeLeadConfidence(lead);

  return {
    ...lead,
    opportunityScore,
    scoreBreakdown: breakdown,
    confidence,
  };
}

export function buildTemplateExplanation(
  lead: LeadScoutLead,
  service: LeadScoutService
): string {
  const area = lead.locality ? `${lead.locality}, ${lead.city}` : lead.city;
  const ratingText =
    typeof lead.rating === 'number' && typeof lead.reviews === 'number'
      ? `${lead.rating.toFixed(1)}★ across ${lead.reviews} Google reviews`
      : typeof lead.reviews === 'number'
        ? `${lead.reviews} Google reviews`
        : 'an active Google Maps listing';
  const check = lead.websiteCheck;

  if (!lead.website) {
    return `${lead.name} in ${area} has ${ratingText} with no website linked on Google Maps. Offering a fast ${service} starter setup gives them an immediate local conversion channel${lead.isMobile ? ', and their mobile number is WhatsApp-ready' : ''}.`;
  }

  if (!check?.checked) {
    return `${lead.name} in ${area} has ${ratingText} and lists ${lead.website}, which has not been audited yet. Review their page directly before pitching ${service} improvements.`;
  }

  if (!check.reachable) {
    return `${lead.name} in ${area} has ${ratingText}, but their listed site (${lead.website}) failed our reachability check (${check.error || 'unreachable'}). Fixing site availability or replacing it is a clear ${service} entry point.`;
  }

  const gaps: string[] = [];
  if (!check.hasHttps) gaps.push('no HTTPS');
  if (!check.hasMobileViewport) gaps.push('no mobile viewport meta');
  if (!check.hasContactOrBookingForm) gaps.push('no contact/booking form');
  if (!check.instagramUrl && (service === 'Social media' || service === 'Video editing')) {
    gaps.push('no Instagram link');
  } else if (!check.hasSocialLinks) {
    gaps.push('no linked social profiles');
  }
  if (typeof check.approxResponseTimeMs === 'number' && check.approxResponseTimeMs > 2500) {
    gaps.push(`approx. ${check.approxResponseTimeMs}ms response time`);
  }

  if (gaps.length === 0) {
    return `${lead.name} in ${area} (${ratingText}) already passes basic HTTPS, mobile, and form checks. Any ${service} pitch should focus on higher conversion polish or content consistency.`;
  }

  return `${lead.name} in ${area} shows real demand (${ratingText}), while our check found ${gaps.slice(0, 3).join(', ')}. Addressing these gaps is a concrete ${service} pitch angle.`;
}

export async function scoreAndExplainLeads(
  leads: LeadScoutLead[],
  service: LeadScoutService
): Promise<{
  leads: LeadScoutLead[];
  explanationSource: 'gemini' | 'template';
  geminiError?: string;
}> {
  const scored = leads
    .map((lead) => {
      const s = scoreSingleLead(lead, service);
      return {
        ...s,
        explanation: buildTemplateExplanation(s, service),
      };
    })
    .sort((a, b) => b.opportunityScore - a.opportunityScore);

  if (scored.length === 0) {
    return { leads: scored, explanationSource: 'template' };
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (
    !apiKey ||
    apiKey === 'MY_GEMINI_API_KEY' ||
    !isProviderConfigured('gemini') ||
    !isProviderEnabled('gemini')
  ) {
    return { leads: scored, explanationSource: 'template' };
  }

  const targetSlice = scored.slice(0, 20);
  const runExplainChunk = async (chunkSlice: typeof targetSlice) => {
    const chunkFacts = chunkSlice.map((l) => {
      const audited = Boolean(l.websiteCheck?.checked && l.websiteCheck?.reachable);
      return {
        id: l.id,
        name: l.name,
        area: l.locality ? `${l.locality}, ${l.city}` : l.city,
        rating: l.rating ?? null,
        reviews: l.reviews ?? 0,
        hasWebsite: Boolean(l.website),
        websiteChecked: Boolean(l.websiteCheck?.checked),
        reachable: l.websiteCheck?.checked ? Boolean(l.websiteCheck?.reachable) : null,
        hasHttps: audited ? Boolean(l.websiteCheck?.hasHttps) : null,
        hasMobileViewport: audited ? Boolean(l.websiteCheck?.hasMobileViewport) : null,
        hasContactOrBookingForm: audited ? Boolean(l.websiteCheck?.hasContactOrBookingForm) : null,
        hasSocialLinks: audited ? Boolean(l.websiteCheck?.hasSocialLinks) : null,
        hasInstagram: audited ? Boolean(l.websiteCheck?.instagramUrl) : null,
        approxResponseTimeMs: audited ? (l.websiteCheck?.approxResponseTimeMs ?? null) : null,
        error: l.websiteCheck?.error ?? null,
        opportunityScore: l.opportunityScore,
        firedRules: l.scoreBreakdown.map((b) => `${b.label} (+${b.points})`),
      };
    });

    const prompt = `Write a concise 2 to 3 line explanation (max 45 words, at least 12 words) for each Indian local business explaining WHY it is a good or weak "${service}" opportunity, grounded ONLY in the supplied JSON facts.
STRICT RULES:
- Return an entry for EVERY business in Facts (exactly ${chunkFacts.length} items).
- Copy the exact "id" and "name" string from each input object verbatim into every output object.
- Mention ONLY verified facts from the JSON (rating, reviews, missing website, HTTPS, mobile viewport, contact/booking form, social/Instagram links, approx response time, or unreachable error).
- NEVER invent traffic numbers, revenue, follower counts, ad spend, or unverified claims.
- If websiteChecked is false and hasWebsite is true, explicitly state the site has not been audited yet.
- Return a JSON object matching { "explanations": [{ "id": string, "name": string, "explanation": string }] }.

Facts:
${JSON.stringify(chunkFacts)}`;

    const { result: response, modelUsed } = await callGeminiWithFallback(
      (ai, model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...fastThinkingConfig(model),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                explanations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      name: { type: Type.STRING },
                      explanation: { type: Type.STRING },
                    },
                    required: ['id', 'name', 'explanation'],
                  },
                },
              },
              required: ['explanations'],
            },
          },
        }),
      { timeoutMs: 14000 }
    );

    const parsedRaw = safeParseGeminiJson<unknown>(response.text, {});
    const objRecord =
      parsedRaw && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)
        ? (parsedRaw as Record<string, unknown>)
        : null;
    const firstArrayValue = objRecord
      ? Object.values(objRecord).find((v) => Array.isArray(v))
      : undefined;
    const parsedList: Array<{ id?: unknown; name?: unknown; explanation?: unknown }> = Array.isArray(
      parsedRaw
    )
      ? parsedRaw
      : Array.isArray(objRecord?.explanations)
        ? objRecord.explanations
        : Array.isArray(objRecord?.items)
          ? objRecord.items
          : Array.isArray(objRecord?.results)
            ? objRecord.results
            : Array.isArray(objRecord?.leads)
              ? objRecord.leads
              : Array.isArray(firstArrayValue)
                ? (firstArrayValue as Array<{ id?: unknown; name?: unknown; explanation?: unknown }>)
                : [];

    const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
    const validIds = new Map(chunkSlice.map((l) => [l.id.toLowerCase(), l.id]));
    const validNormIds = new Map(chunkSlice.map((l) => [norm(l.id), l.id]));
    const validNames = new Map(chunkSlice.map((l) => [l.name.trim().toLowerCase(), l.id]));
    const validNormNames = new Map(chunkSlice.map((l) => [norm(l.name), l.id]));
    const chunkMap = new Map<string, string>();
    parsedList.forEach((item, idx) => {
      const exp = typeof item?.explanation === 'string' ? item.explanation.trim().slice(0, 320) : '';
      if (exp.length <= 15) return;
      const rawId = item?.id !== undefined && item?.id !== null ? String(item.id).trim() : '';
      const rawName = item?.name !== undefined && item?.name !== null ? String(item.name).trim() : '';
      let matchedId =
        validIds.get(rawId.toLowerCase()) ||
        (rawId ? validNormIds.get(norm(rawId)) : undefined) ||
        validNames.get(rawName.toLowerCase()) ||
        (rawName ? validNormNames.get(norm(rawName)) : undefined) ||
        validNames.get(rawId.toLowerCase());
      if (!matchedId && parsedList.length === chunkSlice.length && chunkSlice[idx]) {
        matchedId = chunkSlice[idx].id;
      }
      if (matchedId) {
        chunkMap.set(matchedId, exp);
      }
    });

    return { chunkMap, modelUsed, parsedCount: parsedList.length };
  };

  try {
    const CHUNK_SIZE = 10;
    const chunks: Array<typeof targetSlice> = [];
    for (let i = 0; i < targetSlice.length; i += CHUNK_SIZE) {
      chunks.push(targetSlice.slice(i, i + CHUNK_SIZE));
    }

    const chunkOutcomes = await Promise.allSettled(chunks.map((c) => runExplainChunk(c)));
    const byId = new Map<string, string>();
    let lastModel = 'gemini';
    let lastErr: string | undefined;

    for (const outcome of chunkOutcomes) {
      if (outcome.status === 'fulfilled') {
        lastModel = outcome.value.modelUsed;
        for (const [k, v] of outcome.value.chunkMap.entries()) {
          byId.set(k, v);
        }
      } else {
        lastErr = sanitizeGeminiError(outcome.reason, 'Batch explanation failed');
      }
    }

    if (byId.size === 0) {
      const msg = lastErr || `Gemini returned no matching lead explanations (target=${targetSlice.length})`;
      recordProviderUsage('gemini', false, 0, msg, { endpoint: `leadscout_score_explain:${lastModel}` });
      return { leads: scored, explanationSource: 'template', geminiError: msg };
    }

    recordProviderUsage('gemini', true, 1, undefined, {
      endpoint: `leadscout_score_explain:${lastModel}`,
    });

    return {
      leads: scored.map((l) => ({
        ...l,
        explanation: byId.get(l.id) || l.explanation,
      })),
      explanationSource: 'gemini',
    };
  } catch (err) {
    const msg = sanitizeGeminiError(err, 'Batch explanation failed');
    recordProviderUsage('gemini', false, 0, msg, {
      endpoint: 'leadscout_score_explain',
    });
    return { leads: scored, explanationSource: 'template', geminiError: msg };
  }
}
