import type { BusinessLead } from '../../src/types/domain.ts';
import type { ParsedLeadQuery, ParsedQuery } from '../../src/types/leadscout.ts';
import { normalizeService } from './parseQuery.ts';

export function getDemoBusinessLeads(
  parsed: ParsedLeadQuery | ParsedQuery,
  maxLeads: number
): BusinessLead[] {
  const now = new Date().toISOString();
  const city = parsed.city || 'Jaipur';
  const locality = parsed.locality || (city === 'Jaipur' ? 'Malviya Nagar' : 'Central Market');
  const category = parsed.category || 'Gyms';
  const serviceLabel = normalizeService(parsed.service);
  const catLower = category.toLowerCase();

  const isGym = catLower.includes('gym') || catLower.includes('fitness');
  const isDentist = catLower.includes('dent') || catLower.includes('clinic');
  const isCafe = catLower.includes('cafe') || catLower.includes('restaurant');
  const isSalon = catLower.includes('salon') || catLower.includes('spa');

  const templates: Array<{
    name: string;
    area: string;
    phone?: string;
    website?: string;
    rating: number;
    reviews: number;
  }> = isGym
    ? [
        {
          name: `${locality} Iron Fitness & Gym`,
          area: `${locality}, ${city}`,
          phone: '+91 98290 45123',
          website: 'http://ironfitnessjaipur.example.in',
          rating: 4.3,
          reviews: 34,
        },
        {
          name: `Apex Strength Studio`,
          area: `Vaishali Nagar, ${city}`,
          phone: '09785123456',
          website: undefined,
          rating: 4.6,
          reviews: 22,
        },
        {
          name: `PinkCity Powerhouse Gym`,
          area: `C-Scheme, ${city}`,
          phone: '0141-2367890',
          website: 'https://pinkcitypowerhouse.example.com',
          rating: 4.1,
          reviews: 118,
        },
        {
          name: `FitCore Transformation Hub`,
          area: `Mansarovar, ${city}`,
          phone: '91 8824011987',
          website: undefined,
          rating: 4.4,
          reviews: 19,
        },
        {
          name: `Raja Park CrossFit Arena`,
          area: `Raja Park, ${city}`,
          phone: '+91 77378 65432',
          website: 'http://rajaparkcrossfit.example.in',
          rating: 3.9,
          reviews: 41,
        },
        {
          name: `Metro Muscle & Cardio Club`,
          area: `Tonk Road, ${city}`,
          phone: '0141-2721104',
          website: undefined,
          rating: 4.0,
          reviews: 28,
        },
      ]
    : isDentist
      ? [
          {
            name: `SmileCraft Dental & Implant Center`,
            area: `${locality}, ${city}`,
            phone: '+91 98281 33445',
            website: undefined,
            rating: 4.7,
            reviews: 27,
          },
          {
            name: `Aarogya Dental Care`,
            area: `Vaishali Nagar, ${city}`,
            phone: '0141-2448899',
            website: 'http://aarogyadental.example.in',
            rating: 4.2,
            reviews: 44,
          },
          {
            name: `PearlRoot Orthodontics`,
            area: `C-Scheme, ${city}`,
            phone: '9929011223',
            website: 'https://pearlroot.example.com',
            rating: 4.5,
            reviews: 95,
          },
          {
            name: `CityCare Dental Studio`,
            area: `Mansarovar, ${city}`,
            phone: '+91 80034 99812',
            website: undefined,
            rating: 4.3,
            reviews: 16,
          },
        ]
      : isCafe
        ? [
            {
              name: `Roast & Clay Coffee House`,
              area: `${locality}, ${city}`,
              phone: '+91 98112 77441',
              website: undefined,
              rating: 4.5,
              reviews: 38,
            },
            {
              name: `Banyan Courtyard Cafe`,
              area: `C-Scheme, ${city}`,
              phone: '0731-4092211',
              website: 'http://banyancafe.example.in',
              rating: 4.2,
              reviews: 64,
            },
            {
              name: `Chai & Sourdough Co.`,
              area: `Vijay Nagar, ${city}`,
              phone: '9660012345',
              website: undefined,
              rating: 4.6,
              reviews: 21,
            },
            {
              name: `Amber Brew Bistro`,
              area: `Palasia, ${city}`,
              phone: '+91 70145 88321',
              website: 'https://amberbrew.example.com',
              rating: 4.4,
              reviews: 142,
            },
          ]
        : isSalon
          ? [
              {
                name: `Velvet Scissors Hair & Beauty`,
                area: `${locality}, ${city}`,
                phone: '+91 98295 11220',
                website: undefined,
                rating: 4.4,
                reviews: 29,
              },
              {
                name: `Aura Luxe Salon & Spa`,
                area: `Koregaon Park, ${city}`,
                phone: '020-26158899',
                website: 'http://auraluxe.example.in',
                rating: 4.1,
                reviews: 47,
              },
              {
                name: `GlowCraft Bridal Studio`,
                area: `Baner, ${city}`,
                phone: '9887098765',
                website: undefined,
                rating: 4.7,
                reviews: 18,
              },
            ]
          : [
              {
                name: `${city} Prime ${category}`,
                area: `${locality}, ${city}`,
                phone: '+91 98290 12345',
                website: undefined,
                rating: 4.4,
                reviews: 26,
              },
              {
                name: `Shree Ganesh ${category} Center`,
                area: `Station Road, ${city}`,
                phone: '0141-2204455',
                website: `http://${city.toLowerCase().replace(/\s+/g, '')}center.example.in`,
                rating: 4.1,
                reviews: 42,
              },
              {
                name: `Nirman ${category} Studio`,
                area: `Civil Lines, ${city}`,
                phone: '8955011223',
                website: undefined,
                rating: 4.6,
                reviews: 15,
              },
              {
                name: `Royal Heritage ${category}`,
                area: `Main Market, ${city}`,
                phone: '+91 76650 33445',
                website: `https://royal${city.toLowerCase().replace(/\s+/g, '')}.example.com`,
                rating: 4.3,
                reviews: 108,
              },
            ];

  const citySlug = city.toLowerCase().replace(/[^a-z0-9]/g, '_') || 'city';
  const catSlug = category.toLowerCase().replace(/[^a-z0-9]/g, '_') || 'biz';

  const demoPhoto = isGym
    ? '/src/assets/images/demo_fitness_gym_1795950033111.jpg'
    : isDentist
      ? '/src/assets/images/demo_clinic_coaching_1795950033389.jpg'
      : isCafe
        ? '/src/assets/images/demo_cafe_courtyard_1795950032630.jpg'
        : isSalon
          ? '/src/assets/images/demo_boutique_studio_1795950034186.jpg'
          : '/src/assets/images/jaipur_business_district_1795720231487.jpg';

  const clampedMax = Math.max(1, Math.min(100, Math.floor(maxLeads || 20)));
  const localitiesPool = [
    locality,
    'Vaishali Nagar',
    'C-Scheme',
    'Mansarovar',
    'Raja Park',
    'Tonk Road',
    'Bani Park',
    'Civil Lines',
    'Station Road',
    'Shastri Nagar',
    'JLN Marg',
    'MI Road',
  ];
  const prefixes = [
    'Prime',
    'Urban',
    'Apex',
    'Metro',
    'Royal',
    'Shree',
    'Elite',
    'Nirman',
    'Spark',
    'Zenith',
    'Veda',
    'Surya',
  ];
  const suffixes = isGym
    ? ['Fitness', 'Gym & CrossFit', 'Strength Studio', 'Wellness Club', 'Health Arena']
    : isDentist
      ? ['Dental Care', 'Implant Studio', 'Orthodontics', 'Dental Clinic', 'Smile Center']
      : isCafe
        ? ['Cafe & Roasters', 'Coffee House', 'Bistro', 'Tea Lounge', 'Kitchen']
        : isSalon
          ? ['Salon & Spa', 'Beauty Studio', 'Hair Lounge', 'Makeover Studio', 'Grooming']
          : ['Studio', 'Center', 'Hub', 'Enterprises', 'Services'];

  const allTemplates = [...templates];
  let extraIdx = 0;
  while (allTemplates.length < clampedMax) {
    const locName = localitiesPool[extraIdx % localitiesPool.length];
    const prefix = prefixes[extraIdx % prefixes.length];
    const suffix = suffixes[Math.floor(extraIdx / prefixes.length) % suffixes.length];
    const numSuffix = extraIdx >= prefixes.length * suffixes.length ? ` ${extraIdx + 1}` : '';
    const hasSite = extraIdx % 3 !== 0;
    const isHttps = extraIdx % 5 === 0;
    const slug = `${prefix}${suffix}${extraIdx + 1}`.toLowerCase().replace(/[^a-z0-9]/g, '');
    const phoneDigits = String(9829000000 + ((extraIdx * 7919 + 12345) % 89999999)).slice(0, 10);
    allTemplates.push({
      name: `${locName} ${prefix} ${suffix}${numSuffix}`,
      area: `${locName}, ${city}`,
      phone: extraIdx % 7 === 6 ? undefined : `+91 ${phoneDigits.slice(0, 5)} ${phoneDigits.slice(5)}`,
      website: hasSite
        ? `${isHttps ? 'https' : 'http'}://${slug}.example.in`
        : undefined,
      rating: Number((3.8 + ((extraIdx * 3) % 11) * 0.1).toFixed(1)),
      reviews: 12 + ((extraIdx * 17) % 135),
    });
    extraIdx += 1;
  }

  return allTemplates.slice(0, clampedMax).map((item, idx) => ({
    id: `demo_${citySlug}_${catSlug}_${idx + 1}`,
    providerId: `demo_place_${citySlug}_${catSlug}_${idx + 1}`,
    businessName: item.name,
    category,
    location: item.area,
    address: `Plot ${12 + idx * 7}, ${item.area}, India`,
    country: 'India',
    city,
    locality: item.area.split(',')[0]?.trim(),
    website: item.website,
    publicPhone: item.phone,
    rating: item.rating,
    reviewCount: item.reviews,
    photoUrl: demoPhoto,
    photos: [demoPhoto],
    hasWebsite: Boolean(item.website),
    hasInstagram: false,
    source: 'Demo Dataset',
    sourceUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${item.name} ${item.area}`)}`,
    opportunityScore: item.website ? 65 : 82,
    confidenceScore: 75,
    suggestedServices: [serviceLabel],
    aiExplanation: item.website
      ? `Demo business listed on Google Maps with website (${item.website}) and ${item.reviews} reviews.`
      : `Demo business listed on Google Maps with ${item.reviews} reviews and no website linked.`,
    isDemo: true,
    status: 'active',
    discoveredAt: now,
    lastVerifiedAt: now,
  }));
}
