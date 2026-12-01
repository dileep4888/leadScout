import { Type } from '@google/genai';
import {
  callGeminiWithFallback,
  fastThinkingConfig,
  safeParseGeminiJson,
  sanitizeGeminiError,
} from '../ai.ts';
import { isProviderConfigured, isProviderEnabled, recordProviderUsage } from '../providers/types.ts';
import type {
  MessageLanguage,
  MessageTone,
  ScoredLead,
  SenderProfile,
  ServiceKey,
} from './types.ts';

function pickFirstFinding(lead: ScoredLead, service: ServiceKey): {
  hinglish: string;
  english: string;
} {
  if (!lead.website) {
    return {
      hinglish: 'Google Maps par aapki listing strong hai par website link missing hai',
      english: 'your Google Maps listing is strong but has no website linked',
    };
  }
  if (lead.check.checked && !lead.check.reachable) {
    return {
      hinglish: 'Google Maps par listed website abhi open nahi ho rahi hai',
      english: 'the website linked on your Maps profile is currently not opening',
    };
  }
  if (service === 'video_editing' || service === 'social_media') {
    if (lead.check.checked && !lead.check.socialLinks.instagram) {
      return {
        hinglish: 'website par Instagram ya Reels link show nahi ho raha',
        english: 'your website does not link to an active Instagram or Reels profile',
      };
    }
    return {
      hinglish: `${lead.reviews || 'kaafi'} reviews ke bawajood short-form video presence aur strong ho sakti hai`,
      english: `despite ${lead.reviews || 'solid'} reviews, your short-form video visibility has room to grow`,
    };
  }
  if (lead.check.checked && !lead.check.mobileFriendly) {
    return {
      hinglish: 'website mobile screen par proper fit nahi ho rahi',
      english: 'your website is not mobile-friendly on phone screens',
    };
  }
  if (lead.check.checked && !lead.check.https) {
    return {
      hinglish: 'website par HTTPS security badge missing hai',
      english: 'your website does not use HTTPS yet',
    };
  }
  if (lead.check.checked && !lead.check.hasBooking && !lead.check.hasContactForm) {
    return {
      hinglish: 'website par direct enquiry ya booking form nahi dikh raha',
      english: 'there is no quick enquiry or booking form on your site',
    };
  }
  return {
    hinglish: 'Google Maps par aapke local reviews kaafi acche hain',
    english: 'your business has strong local reviews on Google Maps',
  };
}

function serviceOfferText(service: ServiceKey): { hinglish: string; english: string } {
  switch (service) {
    case 'website':
      return {
        hinglish: 'fast, mobile-friendly website aur booking form bana kar de sakta hoon',
        english: 'build a fast mobile-friendly site with direct enquiry & booking',
      };
    case 'seo':
      return {
        hinglish: 'local SEO aur website speed improve karke zyada calls laane mein help kar sakta hoon',
        english: 'improve your local Google ranking and site speed for more calls',
      };
    case 'video_editing':
      return {
        hinglish: 'short Reels aur promo videos edit karke local reach badha sakta hoon',
        english: 'edit crisp Reels and short promo videos to boost local footfall',
      };
    case 'social_media':
      return {
        hinglish: 'Instagram content aur consistent local posting manage kar sakta hoon',
        english: 'manage regular Instagram Reels and local content campaigns',
      };
  }
}

export function buildFallbackMessages(
  lead: ScoredLead,
  service: ServiceKey,
  tone: MessageTone,
  senderProfile?: Partial<SenderProfile>
): { hinglish: string; english: string } {
  const finding = pickFirstFinding(lead, service);
  const offer = serviceOfferText(service);
  const senderName = senderProfile?.name?.trim();
  const portfolio = senderProfile?.portfolioLink?.trim();

  const introHi = senderName ? `Hi ${lead.name} team, main ${senderName} hoon.` : `Hi ${lead.name} team,`;
  const introEn = senderName ? `Hi ${lead.name} team, I'm ${senderName}.` : `Hi ${lead.name} team,`;
  const portLineHi = portfolio ? ` Work samples: ${portfolio}.` : '';
  const portLineEn = portfolio ? ` Portfolio: ${portfolio}.` : '';

  if (tone === 'short') {
    return {
      hinglish: `${introHi} Dekha ki ${finding.hinglish}. Main aapke liye ${offer.hinglish}.${portLineHi} Agar interest na ho toh bata dena, dobara message nahi karunga.`,
      english: `${introEn} Noticed ${finding.english}. I can ${offer.english}.${portLineEn} If not relevant right now, just let me know and I won't follow up.`,
    };
  }

  if (tone === 'formal') {
    return {
      hinglish: `Namaste ${lead.name} team,${senderName ? ` main ${senderName} bol raha hoon.` : ''} Maine notice kiya ki ${finding.hinglish}. Main businesses ke liye ${offer.hinglish}.${portLineHi} Chhota sample share karun? Agar interest na ho toh bata dena, dobara message nahi karunga.`,
      english: `Hello ${lead.name} team,${senderName ? ` my name is ${senderName}.` : ''} I noticed ${finding.english}. I help local businesses ${offer.english}.${portLineEn} Happy to share a quick sample—if you're not looking right now, just let me know and I won't follow up.`,
    };
  }

  // friendly (default)
  return {
    hinglish: `${introHi} Aaj Maps par aapka page dekha—notice kiya ki ${finding.hinglish}. Main aapke liye ${offer.hinglish}.${portLineHi} Bataiye ek quick idea bhejun? Interest na ho toh bata dena, dobara message nahi karunga.`,
    english: `${introEn} Came across your listing today and noticed ${finding.english}. I'd love to help ${offer.english}.${portLineEn} Want me to send a quick 2-line idea? If not interested, just let me know and I won't bother you again.`,
  };
}

export async function generateMessagesBatch(
  leads: ScoredLead[],
  service: ServiceKey,
  tone: MessageTone = 'friendly',
  senderProfile?: Partial<SenderProfile>
): Promise<ScoredLead[]> {
  if (leads.length === 0) return leads;

  const fallbackAll = () =>
    leads.map((lead) => ({
      ...lead,
      message: buildFallbackMessages(lead, service, tone, senderProfile),
    }));

  if (!isProviderConfigured('gemini') || !isProviderEnabled('gemini')) {
    return fallbackAll();
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return fallbackAll();
  }

  const targetLeads = leads.slice(0, 15);
  const runBatchChunk = async (chunk: ScoredLead[]) => {
    const compactPayload = chunk.map((l) => ({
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
    }));

    const senderLine = senderProfile?.name
      ? `Sender Name: ${senderProfile.name.trim()}. Portfolio: ${senderProfile.portfolioLink?.trim() || 'none'}.`
      : 'No sender name provided; keep greeting natural.';

    const prompt = `Draft personalised WhatsApp outreach messages in BOTH Hinglish and natural English for each Indian local business below.
Freelancer service offered: ${service.replace('_', ' ')}
Tone: ${tone} ("short" = ultra concise 2 sentences, "friendly" = warm conversational, "formal" = polite & crisp)
${senderLine}

STRICT RULES:
1. Mention 1 specific, real finding from that business's data (never invent stats, client names, or guarantees).
2. State 1 clear, practical offer relevant to ${service.replace('_', ' ')}.
3. Keep EACH message strictly UNDER 60 words.
4. End Hinglish messages with: "Agar interest na ho toh bata dena, dobara message nahi karunga."
5. End English messages with a polite opt-out like: "If not relevant, just let me know and I won't follow up."
6. Return JSON array of { "id": string, "hinglish": string, "english": string }.

Businesses:
${JSON.stringify(compactPayload)}`;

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
                  hinglish: { type: Type.STRING },
                  english: { type: Type.STRING },
                },
              },
            },
          },
        }),
      { timeoutMs: 14000 }
    );

    const parsed = safeParseGeminiJson<Array<{ id?: string; hinglish?: string; english?: string }>>(
      response.text,
      []
    );
    return { parsed, modelUsed };
  };

  try {
    const CHUNK_SIZE = 5;
    const chunks: ScoredLead[][] = [];
    for (let i = 0; i < targetLeads.length; i += CHUNK_SIZE) {
      chunks.push(targetLeads.slice(i, i + CHUNK_SIZE));
    }

    const outcomes = await Promise.allSettled(chunks.map((c) => runBatchChunk(c)));
    const byId = new Map<string, { hinglish: string; english: string }>();
    let lastModel = 'gemini';

    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled') {
        lastModel = outcome.value.modelUsed;
        if (Array.isArray(outcome.value.parsed)) {
          for (const item of outcome.value.parsed) {
            if (item?.id && typeof item.hinglish === 'string' && typeof item.english === 'string') {
              byId.set(item.id, {
                hinglish: item.hinglish.trim().slice(0, 500),
                english: item.english.trim().slice(0, 500),
              });
            }
          }
        }
      }
    }

    recordProviderUsage('gemini', byId.size > 0, byId.size > 0 ? 1 : 0, undefined, {
      endpoint: `leadscout_messages:${lastModel}`,
    });

    return leads.map((lead) => ({
      ...lead,
      message: byId.get(lead.id) || buildFallbackMessages(lead, service, tone, senderProfile),
    }));
  } catch (err) {
    const msg = sanitizeGeminiError(err, 'Message generation batch failed');
    recordProviderUsage('gemini', false, 0, msg, { endpoint: 'leadscout_messages' });
    return fallbackAll();
  }
}

export async function generateSingleMessage(
  lead: ScoredLead,
  service: ServiceKey,
  tone: MessageTone,
  _language: MessageLanguage = 'hinglish',
  senderProfile?: Partial<SenderProfile>
): Promise<{ hinglish: string; english: string }> {
  const [updated] = await generateMessagesBatch([lead], service, tone, senderProfile);
  return updated?.message || buildFallbackMessages(lead, service, tone, senderProfile);
}
