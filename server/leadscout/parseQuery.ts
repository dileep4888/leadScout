import { Type } from '@google/genai';
import type {
  LeadScoutIntent,
  LeadScoutService,
  ParsedLeadQuery,
  ParsedQuery,
  ServiceKey,
} from '../../src/types/leadscout.ts';
import { callGeminiWithFallback, fastThinkingConfig, sanitizeGeminiError } from '../ai.ts';
import {
  isProviderConfigured,
  isProviderEnabled,
  recordProviderUsage,
} from '../providers/types.ts';

const VALID_SERVICES: LeadScoutService[] = [
  'Website',
  'SEO',
  'Video editing',
  'Social media',
];

const VALID_INTENTS: LeadScoutIntent[] = [
  'bad_website',
  'no_website',
  'low_seo',
  'low_social',
  'video_growth',
  'general',
];

const KNOWN_CITIES: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\bnew delhi\b/i, canonical: 'New Delhi' },
  { pattern: /\bdelhi\b/i, canonical: 'Delhi' },
  { pattern: /\bjaipur\b/i, canonical: 'Jaipur' },
  { pattern: /\bmumbai\b/i, canonical: 'Mumbai' },
  { pattern: /\bbengaluru\b|\bbangalore\b/i, canonical: 'Bengaluru' },
  { pattern: /\bpune\b/i, canonical: 'Pune' },
  { pattern: /\bhyderabad\b/i, canonical: 'Hyderabad' },
  { pattern: /\bchennai\b/i, canonical: 'Chennai' },
  { pattern: /\bkolkata\b/i, canonical: 'Kolkata' },
  { pattern: /\bahmedabad\b/i, canonical: 'Ahmedabad' },
  { pattern: /\bsurat\b/i, canonical: 'Surat' },
  { pattern: /\bindore\b/i, canonical: 'Indore' },
  { pattern: /\bchandigarh\b/i, canonical: 'Chandigarh' },
  { pattern: /\blucknow\b/i, canonical: 'Lucknow' },
  { pattern: /\bnoida\b/i, canonical: 'Noida' },
  { pattern: /\bgurugram\b|\bgurgaon\b/i, canonical: 'Gurugram' },
  { pattern: /\bkochi\b/i, canonical: 'Kochi' },
  { pattern: /\budaipur\b/i, canonical: 'Udaipur' },
  { pattern: /\bjodhpur\b/i, canonical: 'Jodhpur' },
  { pattern: /\bkota\b/i, canonical: 'Kota' },
  { pattern: /\bbhopal\b/i, canonical: 'Bhopal' },
  { pattern: /\bnagpur\b/i, canonical: 'Nagpur' },
  { pattern: /\bvadodara\b/i, canonical: 'Vadodara' },
  { pattern: /\bnashik\b/i, canonical: 'Nashik' },
  { pattern: /\bpatna\b/i, canonical: 'Patna' },
  { pattern: /\branchi\b/i, canonical: 'Ranchi' },
  { pattern: /\bbhubaneswar\b/i, canonical: 'Bhubaneswar' },
  { pattern: /\bdehradun\b/i, canonical: 'Dehradun' },
  { pattern: /\bamritsar\b/i, canonical: 'Amritsar' },
  { pattern: /\bludhiana\b/i, canonical: 'Ludhiana' },
  { pattern: /\bvaranasi\b/i, canonical: 'Varanasi' },
  { pattern: /\bagra\b/i, canonical: 'Agra' },
  { pattern: /\bkanpur\b/i, canonical: 'Kanpur' },
  { pattern: /\bthane\b/i, canonical: 'Thane' },
  { pattern: /\bnavi mumbai\b/i, canonical: 'Navi Mumbai' },
  { pattern: /\bfaridabad\b/i, canonical: 'Faridabad' },
  { pattern: /\bghaziabad\b/i, canonical: 'Ghaziabad' },
  { pattern: /\brajkot\b/i, canonical: 'Rajkot' },
  { pattern: /\bmadurai\b/i, canonical: 'Madurai' },
  { pattern: /\bcoimbatore\b/i, canonical: 'Coimbatore' },
  { pattern: /\bvisakhapatnam\b|\bvizag\b/i, canonical: 'Visakhapatnam' },
  { pattern: /\bguwahati\b/i, canonical: 'Guwahati' },
  { pattern: /\bmangalore\b|\bmangaluru\b/i, canonical: 'Mangaluru' },
  { pattern: /\bmysore\b|\bmysuru\b/i, canonical: 'Mysuru' },
  { pattern: /\bsrinagar\b/i, canonical: 'Srinagar' },
  { pattern: /\braipur\b/i, canonical: 'Raipur' },
];

const KNOWN_LOCALITIES: string[] = [
  'Malviya Nagar',
  'Vaishali Nagar',
  'Mansarovar',
  'C-Scheme',
  'C Scheme',
  'Raja Park',
  'Tonk Road',
  'Jagatpura',
  'Bandra',
  'Andheri',
  'Powai',
  'Juhu',
  'Lower Parel',
  'Koramangala',
  'Indiranagar',
  'Whitefield',
  'HSR Layout',
  'Jayanagar',
  'Connaught Place',
  'Saket',
  'Hauz Khas',
  'Rohini',
  'Dwarka',
  'Lajpat Nagar',
  'Gomti Nagar',
  'Hazratganj',
  'Koregaon Park',
  'Kothrud',
  'Viman Nagar',
  'Baner',
  'Hinjewadi',
  'Banjara Hills',
  'Jubilee Hills',
  'Madhapur',
  'Gachibowli',
  'Anna Nagar',
  'T Nagar',
  'Adyar',
  'Velachery',
  'Salt Lake',
  'Park Street',
  'New Town',
  'Vijay Nagar',
  'Palasia',
  'Cyber Hub',
  'DLF Phase',
  'Sector 18',
  'Sector 62',
];

const CATEGORY_MAP: Array<{ pattern: RegExp; category: string }> = [
  { pattern: /\b(gyms?|fitness\s*cent(?:er|re)s?|health\s*clubs?|crossfit)\b/i, category: 'Gyms' },
  { pattern: /\b(dentists?|dental\s*clinics?)\b/i, category: 'Dentists' },
  { pattern: /\b(clinics?|doctors?|hospitals?|physio(?:therapy)?|dermatologists?)\b/i, category: 'Clinics' },
  { pattern: /\b(cafes?|coffee\s*shops?)\b/i, category: 'Cafes' },
  { pattern: /\b(restaurants?|dhabas?|eateries|bistros?)\b/i, category: 'Restaurants' },
  { pattern: /\b(bakeries|bakery|cake\s*shops?|sweet\s*shops?|mithai)\b/i, category: 'Bakeries' },
  { pattern: /\b(salons?|parlours?|parlors?|spas?|beauty\s*studios?|barbers?)\b/i, category: 'Salons & Spas' },
  { pattern: /\b(coaching|tuitions?|institutes?|academ(?:y|ies)|classes)\b/i, category: 'Coaching Centers' },
  { pattern: /\b(real\s*estate|property\s*dealers?|builders?|realtors?)\b/i, category: 'Real Estate Agencies' },
  { pattern: /\b(hotels?|resorts?|homestays?|guest\s*houses?)\b/i, category: 'Hotels & Resorts' },
  { pattern: /\b(boutiques?|clothing\s*stores?|fashion\s*stores?|saree|lehenga)\b/i, category: 'Boutiques' },
  { pattern: /\b(jewellers?|jewelers?|jewellery|jewelry)\b/i, category: 'Jewellery Stores' },
  { pattern: /\b(interior\s*designers?|architects?)\b/i, category: 'Interior Designers' },
  { pattern: /\b(photographers?|photography\s*studios?|wedding\s*studios?)\b/i, category: 'Photography Studios' },
  { pattern: /\b(yoga\s*studios?|pilates)\b/i, category: 'Yoga Studios' },
  { pattern: /\b(chartered\s*accountants?|ca\s*firms?|tax\s*consultants?)\b/i, category: 'CA & Tax Firms' },
  { pattern: /\b(lawyers?|advocates?|law\s*firms?)\b/i, category: 'Law Firms' },
  { pattern: /\b(car\s*detailing|garages?|auto\s*repair|car\s*wash)\b/i, category: 'Auto & Car Detailing' },
  { pattern: /\b(pet\s*shops?|vets?|veterinary)\b/i, category: 'Pet Clinics & Shops' },
  { pattern: /\b(schools?|preschools?|play\s*schools?)\b/i, category: 'Schools' },
  { pattern: /\b(travel\s*agenc(?:y|ies)|tour\s*operators?)\b/i, category: 'Travel Agencies' },
];

export function normalizeService(service?: string): LeadScoutService {
  if (!service) return 'Website';
  const match = VALID_SERVICES.find(
    (s) => s.toLowerCase() === service.trim().toLowerCase()
  );
  if (match) return match;
  const lower = service.toLowerCase();
  if (lower.includes('seo')) return 'SEO';
  if (lower.includes('video') || lower.includes('reel')) return 'Video editing';
  if (lower.includes('social') || lower.includes('insta')) return 'Social media';
  return 'Website';
}

function titleCase(str: string): string {
  return str
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function detectIntent(query: string, service: LeadScoutService): LeadScoutIntent {
  const lower = query.toLowerCase();
  if (
    /\b(no\s*website|without\s*website|website\s*nahi|site\s*nahi|bina\s*website|nahi\s*hai\s*website|no\s*site)\b/i.test(
      lower
    )
  ) {
    return 'no_website';
  }
  if (
    /\b(kharab|bekar|purani|outdated|slow|broken|ugly|responsive\s*nahi|mobile\s*friendly\s*nahi|bad\s*website|poor\s*website|weak\s*website|website\s*issue|website\s*kharab)\b/i.test(
      lower
    )
  ) {
    return 'bad_website';
  }
  if (/\b(seo|google\s*pe\s*nahi|rank\s*nahi|search\s*mein\s*nahi|visibility|gmb|maps\s*rank)\b/i.test(lower)) {
    return 'low_seo';
  }
  if (/\b(reels?|youtube|shorts|video\s*edit(?:ing)?|videograph|shoot)\b/i.test(lower)) {
    return 'video_growth';
  }
  if (/\b(instagram|insta|social\s*media|followers\s*kam|page\s*inactive|content\s*nahi)\b/i.test(lower)) {
    return 'low_social';
  }

  switch (service) {
    case 'SEO':
      return 'low_seo';
    case 'Video editing':
      return 'video_growth';
    case 'Social media':
      return 'low_social';
    case 'Website':
    default:
      return 'bad_website';
  }
}

export function parseQueryDeterministic(
  rawQuery: string,
  selectedService?: LeadScoutService | string
): ParsedLeadQuery {
  const clean = rawQuery.trim().slice(0, 300);
  const service = normalizeService(selectedService);

  // 1. Detect City
  let city = '';
  for (const item of KNOWN_CITIES) {
    if (item.pattern.test(clean)) {
      city = item.canonical;
      break;
    }
  }
  if (!city) {
    const hinglishCityMatch = clean.match(
      /^([a-zA-Z\s]{2,28}?)\s+(?:ke|ki|ka|mein|me|main)\b/i
    );
    if (hinglishCityMatch?.[1]) {
      const candidate = hinglishCityMatch[1].trim();
      if (!/^(best|top|good|find|all|local)$/i.test(candidate)) {
        city = titleCase(candidate);
      }
    }
  }
  if (!city) {
    const inCityMatch = clean.match(/\bin\s+([a-zA-Z\s]{2,28}?)(?:,|\s+(?:with|jinki|jinka|jinke|without|for|ke|mein)\b|$)/i);
    if (inCityMatch?.[1]) {
      city = titleCase(inCityMatch[1]);
    }
  }
  if (!city) {
    city = 'Jaipur';
  }

  // 2. Detect Locality
  let locality: string | undefined;
  for (const loc of KNOWN_LOCALITIES) {
    const escaped = loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(clean)) {
      locality = loc === 'C Scheme' ? 'C-Scheme' : loc;
      break;
    }
  }
  if (!locality) {
    const sectorMatch = clean.match(/\b(sector\s*-?\s*\d{1,3}[a-z]?)\b/i);
    if (sectorMatch?.[1]) {
      locality = titleCase(sectorMatch[1].replace(/\s+/g, ' '));
    }
  }

  // 3. Detect Category
  let category = '';
  for (const entry of CATEGORY_MAP) {
    if (entry.pattern.test(clean)) {
      category = entry.category;
      break;
    }
  }
  if (!category) {
    const afterConnector = clean.match(
      /\b(?:ke|ki|ka|mein|me|main|near)\s+([a-zA-Z][a-zA-Z\s]{2,30}?)(?:\s+(?:jinki|jinka|jinke|jinhe|jin|jo|with|without|having|in|for|rating|reviews)\b|$)/i
    );
    if (afterConnector?.[1]) {
      const candidate = afterConnector[1].trim();
      if (candidate.toLowerCase() !== city.toLowerCase()) {
        category = titleCase(candidate);
      }
    }
  }
  if (!category && KNOWN_CITIES.some((c) => c.pattern.test(clean))) {
    let remainder = clean;
    for (const c of KNOWN_CITIES) {
      remainder = remainder.replace(c.pattern, ' ');
    }
    if (locality) {
      const escLoc = locality.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      remainder = remainder.replace(new RegExp(`\\b${escLoc}\\b`, 'gi'), ' ');
    }
    remainder = remainder
      .replace(/\b(with|without|having|for|in|near|ke|ki|ka|mein|me|main|jinki|jinka|jinke|no|bad|poor|weak|slow|kharab|bekar|website|site|seo|instagram|reels?|rating|reviews?|kam|few|low|best|top|good|find|all|local|[1-5](?:\.\d)?\+?)\b/gi, ' ')
      .replace(/[^a-zA-Z\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (remainder.length >= 3 && remainder.length <= 36) {
      category = titleCase(remainder);
    }
  }
  if (!category) {
    category = 'Local Businesses';
  }

  // 4. Detect minRating
  let minRating: number | undefined;
  const ratingMatch =
    clean.match(/(?:rating|star|stars)\s*(?:above|over|>=|>|at\s*least|min)?\s*([1-4](?:\.\d)?|5(?:\.0)?)\+?/i) ||
    clean.match(/\b([34](?:\.\d)?)\+\s*(?:rating|star|stars)?/i);
  if (ratingMatch?.[1]) {
    const parsed = Number(ratingMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 5) {
      minRating = parsed;
    }
  }

  // 5. Detect maxReviews
  let maxReviews: number | undefined;
  const numReviewsMatch = clean.match(
    /(?:under|below|less\s*than|max|<|<=|kam\s*se\s*kam|se\s*kam)\s*(\d{1,4})\s*reviews?/i
  );
  if (numReviewsMatch?.[1]) {
    const n = Number(numReviewsMatch[1]);
    if (Number.isFinite(n) && n > 0 && n <= 5000) {
      maxReviews = n;
    }
  } else if (/\b(kam\s*reviews?|low\s*reviews?|few\s*reviews?|thore\s*reviews?)\b/i.test(clean)) {
    maxReviews = 50;
  }

  // 6. Detect Intent
  const intent = detectIntent(clean, service);

  const hasExplicitCity = KNOWN_CITIES.some((c) => c.pattern.test(clean));
  const hasExplicitCategory = CATEGORY_MAP.some((c) => c.pattern.test(clean));

  return {
    rawQuery: clean,
    category,
    city,
    locality,
    service,
    intent,
    minRating,
    maxReviews,
    parserSource: 'deterministic',
    confidence: hasExplicitCity && hasExplicitCategory ? 'high' : 'medium',
  };
}

export async function parseQueryWithMeta(
  rawQuery: string,
  selectedService?: LeadScoutService | ServiceKey | string
): Promise<{ parsed: ParsedLeadQuery; geminiError?: string }> {
  const fallback = parseQueryDeterministic(rawQuery, selectedService);

  if (fallback.confidence === 'high') {
    return { parsed: fallback };
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (
    !apiKey ||
    apiKey === 'MY_GEMINI_API_KEY' ||
    !isProviderConfigured('gemini') ||
    !isProviderEnabled('gemini')
  ) {
    return { parsed: fallback };
  }

  try {
    const prompt = `Parse this Indian Hinglish or English lead-discovery search query into structured fields.
User query: "${fallback.rawQuery}"
Selected service: "${fallback.service}"

Rules:
- Keep service strictly as "${fallback.service}".
- Extract business category in clean English plural form (e.g. "Gyms", "Dentists", "Cafes", "Salons & Spas").
- Extract Indian city name (e.g. "Jaipur", "Mumbai", "Delhi", "Pune"). If omitted, keep "${fallback.city}".
- Extract neighborhood/locality only if explicitly mentioned in the query, otherwise return "".
- intent MUST be one of: "bad_website", "no_website", "low_seo", "low_social", "video_growth", "general".
- minRating: number 1..5 only if mentioned, otherwise 0.
- maxReviews: integer > 0 only if mentioned (or 50 if user asks for "kam reviews" / "few reviews"), otherwise 0.`;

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
                category: { type: Type.STRING },
                city: { type: Type.STRING },
                locality: { type: Type.STRING },
                intent: {
                  type: Type.STRING,
                  enum: VALID_INTENTS,
                },
                minRating: { type: Type.NUMBER },
                maxReviews: { type: Type.INTEGER },
              },
            },
          },
        }),
      { timeoutMs: 11000 }
    );

    recordProviderUsage('gemini', true, 1, undefined, { endpoint: `leadscout_parseQuery:${modelUsed}` });
    const rawText = (response.text ?? '{}')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsedJson = JSON.parse(rawText || '{}') as Record<string, unknown>;

    const category =
      typeof parsedJson.category === 'string' && parsedJson.category.trim().length >= 2
        ? parsedJson.category.trim().slice(0, 80)
        : fallback.category;

    const city =
      typeof parsedJson.city === 'string' && parsedJson.city.trim().length >= 2
        ? parsedJson.city.trim().slice(0, 60)
        : fallback.city;

    const locality =
      typeof parsedJson.locality === 'string' && parsedJson.locality.trim().length >= 2
        ? parsedJson.locality.trim().slice(0, 80)
        : fallback.locality;

    const intent =
      typeof parsedJson.intent === 'string' &&
      VALID_INTENTS.includes(parsedJson.intent as LeadScoutIntent)
        ? (parsedJson.intent as LeadScoutIntent)
        : fallback.intent;

    const rawRating = Number(parsedJson.minRating);
    const minRating =
      Number.isFinite(rawRating) && rawRating >= 1 && rawRating <= 5
        ? Math.round(rawRating * 10) / 10
        : fallback.minRating;

    const rawReviews = Number(parsedJson.maxReviews);
    const maxReviews =
      Number.isFinite(rawReviews) && rawReviews > 0 && rawReviews <= 5000
        ? Math.round(rawReviews)
        : fallback.maxReviews;

    return {
      parsed: {
        rawQuery: fallback.rawQuery,
        category,
        city,
        locality,
        service: fallback.service,
        intent,
        minRating,
        maxReviews,
        parserSource: 'gemini',
        confidence: 'high',
      },
    };
  } catch (err) {
    const msg = sanitizeGeminiError(err, 'Gemini parse failed');
    recordProviderUsage('gemini', false, 0, msg, { endpoint: 'leadscout_parseQuery' });
    return { parsed: fallback, geminiError: msg };
  }
}

export async function parseQuery(
  rawQuery: string,
  selectedService: LeadScoutService
): Promise<ParsedLeadQuery>;
export async function parseQuery(
  rawQuery: string,
  selectedService?: ServiceKey
): Promise<ParsedQuery>;
export async function parseQuery(
  rawQuery: string,
  selectedService?: LeadScoutService | ServiceKey | string
): Promise<ParsedLeadQuery>;
export async function parseQuery(
  rawQuery: string,
  selectedService?: LeadScoutService | ServiceKey | string
): Promise<ParsedLeadQuery | ParsedQuery> {
  const { parsed } = await parseQueryWithMeta(rawQuery, selectedService);
  return parsed;
}
