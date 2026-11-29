import type { ParsedQuery, RawMapLead } from './types.ts';

const BASE_DEMO_LEADS: RawMapLead[] = [
  {
    id: 'demo_jaipur_gym_1',
    name: 'IronCore Fitness & Strength',
    category: 'Gym',
    address: 'Plot 24, Tonk Road, Malviya Nagar, Jaipur, Rajasthan 302017',
    phone: '+91 98290 44112',
    whatsappNumber: '919829044112',
    website: 'http://ironcore-jaipur.example',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=IronCore+Fitness+Jaipur',
    rating: 4.2,
    reviews: 234,
    isDemo: true,
    presetCheck: {
      checked: true,
      reachable: true,
      https: false,
      mobileFriendly: false,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: {},
      loadTimeMs: 3420,
      title: 'IronCore Gym Jaipur',
    },
  },
  {
    id: 'demo_jaipur_gym_2',
    name: 'PinkCity Barbell Club',
    category: 'Gym',
    address: '2nd Floor, Amrapali Circle, Vaishali Nagar, Jaipur, Rajasthan 302021',
    phone: '+91 99281 77304',
    whatsappNumber: '919928177304',
    website: undefined,
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=PinkCity+Barbell+Jaipur',
    rating: 4.3,
    reviews: 148,
    isDemo: true,
    presetCheck: {
      checked: false,
      reachable: false,
      https: false,
      mobileFriendly: false,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: {},
    },
  },
  {
    id: 'demo_jaipur_gym_3',
    name: 'Aravalli CrossFit & Mobility',
    category: 'Fitness Center',
    address: '18, Ahinsa Circle, C-Scheme, Jaipur, Rajasthan 302001',
    phone: '+91 94140 88219',
    whatsappNumber: '919414088219',
    website: 'https://aravallicrossfit.example',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Aravalli+CrossFit+Jaipur',
    rating: 4.1,
    reviews: 162,
    isDemo: true,
    presetCheck: {
      checked: true,
      reachable: true,
      https: true,
      mobileFriendly: false,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: { instagram: 'https://instagram.com/aravallicrossfit' },
      loadTimeMs: 2150,
      title: '',
    },
  },
  {
    id: 'demo_jaipur_gym_4',
    name: 'Mansarovar Arena Gym',
    category: 'Gym',
    address: 'Madhyam Marg, Sector 7, Mansarovar, Jaipur, Rajasthan 302020',
    phone: '0141 278 4410',
    whatsappNumber: undefined,
    website: undefined,
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Mansarovar+Arena+Gym+Jaipur',
    rating: 3.9,
    reviews: 41,
    isDemo: true,
    presetCheck: {
      checked: false,
      reachable: false,
      https: false,
      mobileFriendly: false,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: {},
    },
  },
  {
    id: 'demo_jaipur_gym_5',
    name: 'Raja Park Powerhouse Gym',
    category: 'Gym',
    address: 'Gali No 4, Raja Park, Jaipur, Rajasthan 302004',
    phone: '+91 80034 61290',
    whatsappNumber: '918003461290',
    website: 'http://rajaparkgym.example',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Raja+Park+Powerhouse+Gym+Jaipur',
    rating: 4.0,
    reviews: 118,
    isDemo: true,
    presetCheck: {
      checked: true,
      reachable: true,
      https: false,
      mobileFriendly: false,
      hasContactForm: true,
      hasBooking: false,
      socialLinks: {},
      loadTimeMs: 3890,
      title: 'Welcome',
    },
  },
  {
    id: 'demo_jaipur_gym_6',
    name: 'Goldline Wellness & Gym',
    category: 'Fitness Center',
    address: 'Jawahar Lal Nehru Marg, Bapu Nagar, Jaipur, Rajasthan 302015',
    phone: '+91 77260 11920',
    whatsappNumber: '917726011920',
    website: 'https://goldlinewellness.example',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Goldline+Wellness+Jaipur',
    rating: 4.7,
    reviews: 410,
    isDemo: true,
    presetCheck: {
      checked: true,
      reachable: true,
      https: true,
      mobileFriendly: true,
      hasContactForm: true,
      hasBooking: true,
      socialLinks: {
        instagram: 'https://instagram.com/goldlinewellness',
        youtube: 'https://youtube.com/@goldlinewellness',
      },
      loadTimeMs: 820,
      title: 'Goldline Wellness & Gym — Jaipur',
    },
  },
  {
    id: 'demo_jaipur_salon_7',
    name: 'Saffron Glow Unisex Salon',
    category: 'Beauty Salon',
    address: 'D-Block, Malviya Nagar, Jaipur, Rajasthan 302017',
    phone: '+91 98281 30911',
    whatsappNumber: '919828130911',
    website: undefined,
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Saffron+Glow+Salon+Jaipur',
    rating: 4.3,
    reviews: 129,
    isDemo: true,
    presetCheck: {
      checked: false,
      reachable: false,
      https: false,
      mobileFriendly: false,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: {},
    },
  },
  {
    id: 'demo_jaipur_salon_8',
    name: 'Kesar Hair & Bridal Studio',
    category: 'Beauty Salon',
    address: 'Panch Batti, MI Road, Jaipur, Rajasthan 302001',
    phone: '+91 96601 55420',
    whatsappNumber: '919660155420',
    website: 'http://kesarstudio.example',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Kesar+Hair+Studio+Jaipur',
    rating: 4.1,
    reviews: 88,
    isDemo: true,
    presetCheck: {
      checked: true,
      reachable: true,
      https: false,
      mobileFriendly: false,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: { instagram: 'https://instagram.com/kesarstudio' },
      loadTimeMs: 2800,
      title: 'Kesar Studio',
    },
  },
  {
    id: 'demo_jaipur_cafe_9',
    name: 'Roast & Sandstone Cafe',
    category: 'Cafe',
    address: 'Kanti Chandra Road, Bani Park, Jaipur, Rajasthan 302016',
    phone: '+91 97820 41233',
    whatsappNumber: '919782041233',
    website: 'https://roastsandstone.example',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Roast+and+Sandstone+Cafe+Jaipur',
    rating: 4.4,
    reviews: 276,
    isDemo: true,
    presetCheck: {
      checked: true,
      reachable: true,
      https: true,
      mobileFriendly: true,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: {},
      loadTimeMs: 1650,
      title: 'Roast & Sandstone Cafe',
    },
  },
  {
    id: 'demo_jaipur_clinic_10',
    name: 'Aarogya Smile Dental Care',
    category: 'Dentist',
    address: 'Sector 2, Vidyadhar Nagar, Jaipur, Rajasthan 302039',
    phone: '0141 223 9981',
    whatsappNumber: undefined,
    website: 'http://aarogyasmile.example',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Aarogya+Smile+Dental+Jaipur',
    rating: 4.2,
    reviews: 156,
    isDemo: true,
    presetCheck: {
      checked: true,
      reachable: true,
      https: false,
      mobileFriendly: false,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: {},
      loadTimeMs: 3180,
      title: 'Aarogya Dental Clinic',
    },
  },
  {
    id: 'demo_jaipur_coaching_11',
    name: 'Vidyapeeth Apex Coaching',
    category: 'Coaching Institute',
    address: 'Gopalpura Bypass, Malviya Nagar, Jaipur, Rajasthan 302018',
    phone: '+91 95870 22310',
    whatsappNumber: '919587022310',
    website: undefined,
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Vidyapeeth+Apex+Coaching+Jaipur',
    rating: 4.3,
    reviews: 192,
    isDemo: true,
    presetCheck: {
      checked: false,
      reachable: false,
      https: false,
      mobileFriendly: false,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: {},
    },
  },
  {
    id: 'demo_jaipur_gym_12',
    name: 'Surya Metro Fitness Hub',
    category: 'Gym',
    address: 'Shyam Nagar, Ajmer Road, Jaipur, Rajasthan 302019',
    phone: '+91 88901 74512',
    whatsappNumber: '918890174512',
    website: 'https://suryametrofitness.example',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Surya+Metro+Fitness+Jaipur',
    rating: 4.1,
    reviews: 34,
    isDemo: true,
    presetCheck: {
      checked: true,
      reachable: false,
      https: true,
      mobileFriendly: false,
      hasContactForm: false,
      hasBooking: false,
      socialLinks: {},
      error: 'Site timed out after 20s',
    },
  },
];

export function getDemoLeadsForQuery(parsed: ParsedQuery): RawMapLead[] {
  const catLower = parsed.category.toLowerCase();

  // Prioritize category matches if the user asked for gyms, salons, cafes, dentists, coaching, etc.
  const matching = BASE_DEMO_LEADS.filter((lead) => {
    const lCat = (lead.category || '').toLowerCase();
    if (catLower.includes('gym') || catLower.includes('fitness')) {
      return lCat.includes('gym') || lCat.includes('fitness');
    }
    if (catLower.includes('salon')) return lCat.includes('salon');
    if (catLower.includes('cafe') || catLower.includes('coffee')) return lCat.includes('cafe');
    if (catLower.includes('dentist') || catLower.includes('clinic')) {
      return lCat.includes('dentist') || lCat.includes('clinic');
    }
    if (catLower.includes('coaching')) return lCat.includes('coaching');
    return true;
  });

  const pool = matching.length >= 4 ? matching : BASE_DEMO_LEADS;

  return pool
    .filter((lead) => {
      if (parsed.minRating !== undefined && (lead.rating ?? 0) < parsed.minRating) {
        return false;
      }
      if (parsed.maxReviews !== undefined && (lead.reviews ?? 0) > parsed.maxReviews) {
        return false;
      }
      if (parsed.intent === 'no_website' && Boolean(lead.website)) {
        return false;
      }
      return true;
    })
    .map((lead) => ({ ...lead }));
}
