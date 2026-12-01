import { Type } from '@google/genai';
import type {
  LeadMessageTone,
  LeadOutreachMessages,
  LeadScoutLead,
  LeadScoutService,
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

const ALL_TONES: LeadMessageTone[] = ['short', 'friendly', 'formal'];

const HINGLISH_OPTOUT = 'Agar relevant na ho toh bata dena, dobara message nahi karunga.';
const ENGLISH_OPTOUT = "If not relevant right now, just let me know and I won't follow up.";

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function shortBizName(name: string): string {
  const cleaned = name.replace(/\|.*$/, '').trim();
  const base = cleaned.length >= 3 ? cleaned : name.trim();
  if (base.length <= 32) return base;
  return `${base.slice(0, 29).trim()}...`;
}

function pickRealFinding(
  lead: LeadScoutLead,
  service: LeadScoutService
): { hinglish: string; english: string } {
  const check = lead.websiteCheck;
  const reviews = typeof lead.reviews === 'number' && lead.reviews > 0 ? lead.reviews : undefined;

  if (!lead.website) {
    return {
      hinglish: reviews
        ? `Maps par ${reviews} reviews hain par website link missing hai`
        : 'Google Maps listing par abhi website link missing hai',
      english: reviews
        ? `you have ${reviews} Google reviews but no website linked on Maps`
        : 'your Google Maps profile has no website linked yet',
    };
  }

  if (check?.checked && !check.reachable) {
    return {
      hinglish: 'Maps par jo website link hai wo abhi open nahi ho rahi',
      english: 'the website linked on your Google Maps listing is currently not opening',
    };
  }

  if (service === 'Social media' || service === 'Video editing') {
    if (check?.checked && !check.instagramUrl) {
      return {
        hinglish: 'website par Instagram ya Reels link nahi dikh raha',
        english: 'your website does not link to an Instagram or Reels profile yet',
      };
    }
    if (check?.checked && !check.hasSocialLinks) {
      return {
        hinglish: 'website par social media links missing hain',
        english: 'your website is missing visible social media links',
      };
    }
    return {
      hinglish: reviews
        ? `${reviews} reviews ke saath local reach Reels se aur badh sakti hai`
        : 'Google Maps presence ke saath short-form Reels se local reach badh sakti hai',
      english: reviews
        ? `with ${reviews} reviews, short Reels could bring even more local reach`
        : 'short Reels could help grow your local customer reach',
    };
  }

  if (check?.checked && !check.hasMobileViewport) {
    return {
      hinglish: 'aapki website phone screen par mobile-friendly set nahi hai',
      english: 'your website is missing a mobile-friendly viewport setup',
    };
  }

  if (check?.checked && !check.hasHttps) {
    return {
      hinglish: 'aapki website abhi bina HTTPS security ke load ho rahi hai',
      english: 'your website is currently loading without HTTPS security',
    };
  }

  if (check?.checked && !check.hasContactOrBookingForm) {
    return {
      hinglish: 'website par quick enquiry ya booking form nahi dikh raha',
      english: 'your website does not have a quick enquiry or booking form',
    };
  }

  if (check?.checked && typeof check.approxResponseTimeMs === 'number' && check.approxResponseTimeMs > 2500) {
    return {
      hinglish: 'aapki website thoda slow open ho rahi hai',
      english: 'your website is taking a bit long to load',
    };
  }

  return {
    hinglish: reviews
      ? `Google Maps par aapke ${reviews} reviews kaafi strong hain`
      : 'Google Maps par aapki local presence kaafi achhi hai',
    english: reviews
      ? `your business has ${reviews} solid reviews on Google Maps`
      : 'your local listing on Google Maps looks solid',
  };
}

function getServiceOffer(service: LeadScoutService): { hinglish: string; english: string } {
  switch (service) {
    case 'Website':
      return {
        hinglish: 'fast mobile-friendly website aur direct enquiry form bana sakta hoon',
        english: 'build a fast mobile-friendly site with an enquiry form',
      };
    case 'SEO':
      return {
        hinglish: 'local SEO aur website basics improve karke zyada calls laane mein help kar sakta hoon',
        english: 'improve your local SEO and site speed for more enquiries',
      };
    case 'Video editing':
      return {
        hinglish: 'crisp short Reels aur promo videos edit karke local walk-ins badha sakta hoon',
        english: 'edit crisp short Reels and promo clips for local visibility',
      };
    case 'Social media':
      return {
        hinglish: 'consistent Instagram Reels aur local content plan manage kar sakta hoon',
        english: 'manage regular Instagram Reels and local content posts',
      };
  }
}

function clampUnder60Words(body: string, optOut: string): string {
  const cleanOpt = optOut.trim();
  const cleanBody = body.replace(/\s+/g, ' ').trim();
  const combined = `${cleanBody} ${cleanOpt}`.trim();
  if (countWords(combined) < 60) {
    return combined;
  }
  const optWords = countWords(cleanOpt);
  const maxBodyWords = Math.max(12, 58 - optWords);
  const trimmedBody = cleanBody.split(/\s+/).slice(0, maxBodyWords).join(' ').replace(/[,\s]+$/, '');
  const withPeriod = /[.?!]$/.test(trimmedBody) ? trimmedBody : `${trimmedBody}.`;
  return `${withPeriod} ${cleanOpt}`;
}

export function buildTemplateOutreachForTone(
  lead: LeadScoutLead,
  service: LeadScoutService,
  tone: LeadMessageTone
): LeadOutreachMessages {
  const biz = shortBizName(lead.name);
  const finding = pickRealFinding(lead, service);
  const offer = getServiceOffer(service);

  let bodyHi = '';
  let bodyEn = '';

  if (tone === 'short') {
    bodyHi = `Hi ${biz} team, dekha ki ${finding.hinglish}. Main aapke liye ${offer.hinglish}.`;
    bodyEn = `Hi ${biz} team, noticed ${finding.english}. I can ${offer.english}.`;
  } else if (tone === 'formal') {
    bodyHi = `Namaste ${biz} team, maine dekha ki ${finding.hinglish}. Main local businesses ke liye ${offer.hinglish}. Kya ek short sample share karun?`;
    bodyEn = `Hello ${biz} team, I noticed ${finding.english}. I help local businesses ${offer.english}. May I share a brief sample?`;
  } else {
    bodyHi = `Hi ${biz} team! Aaj Maps par aapka page dekha—notice kiya ki ${finding.hinglish}. Main aapke liye ${offer.hinglish}. Ek quick idea bhejun?`;
    bodyEn = `Hi ${biz} team! Saw your Maps listing today and noticed ${finding.english}. I can ${offer.english}. Want me to send a quick idea?`;
  }

  return {
    hinglish: clampUnder60Words(bodyHi, HINGLISH_OPTOUT),
    english: clampUnder60Words(bodyEn, ENGLISH_OPTOUT),
    tone,
    source: 'template',
  };
}

function buildAllTemplateMessages(
  lead: LeadScoutLead,
  service: LeadScoutService
): Record<LeadMessageTone, LeadOutreachMessages> {
  return {
    short: buildTemplateOutreachForTone(lead, service, 'short'),
    friendly: buildTemplateOutreachForTone(lead, service, 'friendly'),
    formal: buildTemplateOutreachForTone(lead, service, 'formal'),
  };
}

function sanitizeGeminiMessage(
  raw: string | undefined,
  lang: 'hinglish' | 'english',
  fallback: string
): string {
  if (!raw || typeof raw !== 'string') return fallback;
  let cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 20) return fallback;

  const hasOptOut =
    lang === 'hinglish'
      ? /(dobara|message nahi|relevant na|interest na)/i.test(cleaned)
      : /(let me know|won't follow up|not relevant|no worries)/i.test(cleaned);

  if (!hasOptOut) {
    cleaned = clampUnder60Words(
      cleaned,
      lang === 'hinglish' ? HINGLISH_OPTOUT : ENGLISH_OPTOUT
    );
  }

  if (countWords(cleaned) >= 60) {
    const words = cleaned.split(/\s+/).slice(0, 58).join(' ');
    cleaned = clampUnder60Words(
      words,
      lang === 'hinglish' ? HINGLISH_OPTOUT : ENGLISH_OPTOUT
    );
  }

  return countWords(cleaned) < 60 ? cleaned : fallback;
}

export async function generateOutreachMessagesBatch(
  leads: LeadScoutLead[],
  service: LeadScoutService,
  requestedTones?: LeadMessageTone[]
): Promise<{
  leads: LeadScoutLead[];
  messageSource: 'gemini' | 'template';
  geminiError?: string;
}> {
  const tones =
    requestedTones && requestedTones.length > 0
      ? requestedTones.filter((t): t is LeadMessageTone => ALL_TONES.includes(t))
      : ALL_TONES;

  const withTemplates = leads.map((lead) => ({
    ...lead,
    messages: buildAllTemplateMessages(lead, service),
  }));

  if (withTemplates.length === 0) {
    return { leads: withTemplates, messageSource: 'template' };
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (
    !apiKey ||
    apiKey === 'MY_GEMINI_API_KEY' ||
    !isProviderConfigured('gemini') ||
    !isProviderEnabled('gemini')
  ) {
    return { leads: withTemplates, messageSource: 'template' };
  }

  const targetLeads = withTemplates.slice(0, 15);
  const runMessageChunk = async (chunkLeads: typeof targetLeads) => {
    const compactFacts = chunkLeads.map((l) => {
      const audited = Boolean(l.websiteCheck?.checked && l.websiteCheck?.reachable);
      return {
        id: l.id,
        name: shortBizName(l.name),
        area: l.locality ? `${l.locality}, ${l.city}` : l.city,
        rating: l.rating ?? null,
        reviews: l.reviews ?? 0,
        hasWebsite: Boolean(l.website),
        websiteChecked: Boolean(l.websiteCheck?.checked),
        reachable: l.websiteCheck?.checked ? Boolean(l.websiteCheck?.reachable) : null,
        hasHttps: audited ? Boolean(l.websiteCheck?.hasHttps) : null,
        hasMobileViewport: audited ? Boolean(l.websiteCheck?.hasMobileViewport) : null,
        hasContactOrBookingForm: audited ? Boolean(l.websiteCheck?.hasContactOrBookingForm) : null,
        hasInstagram: audited ? Boolean(l.websiteCheck?.instagramUrl) : null,
      };
    });

    const prompt = `Draft personalised WhatsApp outreach messages for an Indian freelancer offering "${service}".
Generate tones: ${tones.join(', ')} ("short" = ultra crisp, "friendly" = warm conversational, "formal" = polite & respectful).

STRICT RULES:
1. Copy the exact "id" string from each input business object verbatim into every output item.
2. Mention ONLY 1 real finding from that business's JSON facts (never invent traffic stats, revenue, client names, or guarantees).
3. Each message (both Hinglish and English) MUST be strictly UNDER 60 words.
4. Include a soft opt-out at the end of EVERY message:
   - Hinglish end: "${HINGLISH_OPTOUT}"
   - English end: "${ENGLISH_OPTOUT}"
5. Return a JSON array of { "id": string, "tone": "short"|"friendly"|"formal", "hinglish": string, "english": string }.

Businesses:
${JSON.stringify(compactFacts)}`;

    const { result: response, modelUsed } = await callGeminiWithFallback(
      (ai, model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...fastThinkingConfig(model),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  tone: { type: Type.STRING, enum: ALL_TONES },
                  hinglish: { type: Type.STRING },
                  english: { type: Type.STRING },
                },
              },
            },
          },
        }),
      { timeoutMs: 14000 }
    );

    const parsedRaw = safeParseGeminiJson<unknown>(response.text, []);
    const parsed: Array<{
      id?: unknown;
      tone?: unknown;
      hinglish?: unknown;
      english?: unknown;
    }> = Array.isArray(parsedRaw)
      ? parsedRaw
      : parsedRaw && typeof parsedRaw === 'object'
        ? ((parsedRaw as any).items || (parsedRaw as any).messages || [])
        : [];

    const targetByLowerId = new Map(chunkLeads.map((l) => [l.id.toLowerCase(), l]));
    const chunkMap = new Map<string, Partial<Record<LeadMessageTone, LeadOutreachMessages>>>();
    for (const item of parsed) {
      const normalizedTone = typeof item?.tone === 'string' ? item.tone.trim().toLowerCase() : '';
      const rawId = item?.id !== undefined && item?.id !== null ? String(item.id).trim() : '';
      if (!rawId || !ALL_TONES.includes(normalizedTone as LeadMessageTone)) continue;
      const tone = normalizedTone as LeadMessageTone;
      const leadRef = targetByLowerId.get(rawId.toLowerCase());
      if (!leadRef) continue;
      const fallback = buildTemplateOutreachForTone(leadRef, service, tone);
      const existing = chunkMap.get(leadRef.id) || {};
      existing[tone] = {
        hinglish: sanitizeGeminiMessage(
          typeof item.hinglish === 'string' ? item.hinglish : undefined,
          'hinglish',
          fallback.hinglish
        ),
        english: sanitizeGeminiMessage(
          typeof item.english === 'string' ? item.english : undefined,
          'english',
          fallback.english
        ),
        tone,
        source: 'gemini',
      };
      chunkMap.set(leadRef.id, existing);
    }

    return { chunkMap, modelUsed };
  };

  try {
    const CHUNK_SIZE = 5;
    const chunks: Array<typeof targetLeads> = [];
    for (let i = 0; i < targetLeads.length; i += CHUNK_SIZE) {
      chunks.push(targetLeads.slice(i, i + CHUNK_SIZE));
    }

    const chunkOutcomes = await Promise.allSettled(chunks.map((c) => runMessageChunk(c)));
    const mapById = new Map<string, Partial<Record<LeadMessageTone, LeadOutreachMessages>>>();
    let lastModel = 'gemini';
    let lastErr: string | undefined;

    for (const outcome of chunkOutcomes) {
      if (outcome.status === 'fulfilled') {
        lastModel = outcome.value.modelUsed;
        for (const [k, v] of outcome.value.chunkMap.entries()) {
          mapById.set(k, v);
        }
      } else {
        lastErr = sanitizeGeminiError(outcome.reason, 'Message generation failed');
      }
    }

    if (mapById.size === 0) {
      const msg = lastErr || 'Gemini returned no matching outreach drafts';
      recordProviderUsage('gemini', false, 0, msg, { endpoint: `leadscout_messages:${lastModel}` });
      return { leads: withTemplates, messageSource: 'template', geminiError: msg };
    }

    recordProviderUsage('gemini', true, 1, undefined, {
      endpoint: `leadscout_messages:${lastModel}`,
    });

    const updated = withTemplates.map((lead) => {
      const generated = mapById.get(lead.id);
      if (!generated) return lead;
      return {
        ...lead,
        messages: {
          short: generated.short || lead.messages.short,
          friendly: generated.friendly || lead.messages.friendly,
          formal: generated.formal || lead.messages.formal,
        },
      };
    });

    return { leads: updated, messageSource: 'gemini' };
  } catch (err) {
    const msg = sanitizeGeminiError(err, 'Message generation failed');
    recordProviderUsage('gemini', false, 0, msg, {
      endpoint: 'leadscout_messages',
    });
    return { leads: withTemplates, messageSource: 'template', geminiError: msg };
  }
}
