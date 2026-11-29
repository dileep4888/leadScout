export type LeadScoutService = 'Website' | 'SEO' | 'Video editing' | 'Social media';

export type LeadScoutIntent =
  | 'bad_website'
  | 'no_website'
  | 'low_seo'
  | 'low_social'
  | 'video_growth'
  | 'general';

export type LeadConfidence = 'high' | 'medium' | 'low';

export type LeadTrackerStatus = 'New' | 'Contacted' | 'Replied';

export type LeadMessageTone = 'short' | 'friendly' | 'formal';

export interface ParsedLeadQuery {
  rawQuery: string;
  category: string;
  city: string;
  locality?: string;
  service: LeadScoutService;
  intent: LeadScoutIntent;
  minRating?: number;
  maxReviews?: number;
  parserSource: 'gemini' | 'deterministic';
  confidence: 'high' | 'medium';
}

export interface WebsiteCheckResult {
  checked: boolean;
  url?: string;
  reachable: boolean;
  hasHttps: boolean;
  hasMobileViewport: boolean;
  hasContactOrBookingForm: boolean;
  hasSocialLinks: boolean;
  instagramUrl?: string;
  approxResponseTimeMs?: number;
  title?: string;
  imageUrl?: string;
  error?: string;
}

export interface ScoreBreakdownItem {
  ruleId?: string;
  label: string;
  points: number;
  maxPoints?: number;
  max?: number;
  reason?: string;
}

export interface LeadOutreachMessages {
  hinglish: string;
  english: string;
  tone: LeadMessageTone;
  source: 'gemini' | 'template';
}

export interface LeadScoutLead {
  id: string;
  placeId?: string;
  name: string;
  category: string;
  address?: string;
  locality?: string;
  city: string;
  phoneRaw?: string;
  phoneNormalized?: string;
  phone?: string;
  isMobile: boolean;
  whatsappUrl?: string;
  whatsappNumber?: string;
  rating?: number;
  reviews?: number;
  website?: string;
  googleMapsUrl?: string;
  mapsUrl?: string;
  photoUrl?: string;
  photos?: string[];
  websiteCheck?: WebsiteCheckResult;
  presetCheck?: WebsiteCheck;
  opportunityScore: number;
  scoreBreakdown: ScoreBreakdownItem[];
  explanation: string;
  confidence: LeadConfidence;
  messages: Record<LeadMessageTone, LeadOutreachMessages>;
  isDemo: boolean;
}

export type LeadScoutStreamEvent =
  | { type: 'parsed'; parsed: ParsedLeadQuery }
  | { type: 'maps_done'; totalFound: number; isDemo: boolean; cached: boolean }
  | { type: 'analyzing'; index: number; total: number; name: string }
  | { type: 'analyzed'; index: number; total: number; lead: LeadScoutLead; creditsUsed?: number }
  | { type: 'done'; creditsUsed: number; cached: boolean; isDemo?: boolean; leads: LeadScoutLead[] }
  | { type: 'error'; message: string };

export interface LeadScoutHistoryItem {
  id: string;
  query: string;
  service: LeadScoutService;
  createdAt: string;
  leadCount: number;
  isDemo: boolean;
  leads: LeadScoutLead[];
  parsed: ParsedLeadQuery;
}

// Legacy-compatible exports used by existing module helper files
export type Confidence = LeadConfidence;
export type LeadStatus = 'new' | 'contacted' | 'replied';
export type MessageLanguage = 'hinglish' | 'english';
export type MessageTone = LeadMessageTone;
export type ServiceKey = 'website' | 'seo' | 'video_editing' | 'social_media';

export interface SenderProfile {
  name: string;
  service: ServiceKey;
  portfolioLink: string;
}

export interface WebsiteCheck {
  checked: boolean;
  reachable: boolean;
  https: boolean;
  mobileFriendly: boolean;
  hasContactForm: boolean;
  hasBooking: boolean;
  socialLinks: {
    instagram?: string;
    facebook?: string;
    youtube?: string;
    linkedin?: string;
  };
  loadTimeMs?: number;
  title?: string;
  imageUrl?: string;
  error?: string;
}

export interface ScoringRuleDoc {
  id: string;
  label: string;
  maxPoints: number;
  condition: string;
}

export interface ParsedQuery {
  rawQuery: string;
  category: string;
  city: string;
  locality?: string;
  service: ServiceKey;
  intent?: string;
  minRating?: number;
  maxReviews?: number;
}

export interface ScoredLead {
  id: string;
  name: string;
  category?: string;
  address?: string;
  phone?: string;
  whatsappNumber?: string;
  website?: string;
  mapsUrl?: string;
  photoUrl?: string;
  photos?: string[];
  rating?: number;
  reviews?: number;
  check: WebsiteCheck;
  score: number;
  breakdown: ScoreBreakdownItem[];
  confidence: Confidence;
  explanation: string;
  message?: {
    hinglish: string;
    english: string;
  };
  status: LeadStatus;
  isDemo?: boolean;
}

export type SearchStreamEvent =
  | { type: 'parsed'; parsed: ParsedQuery }
  | { type: 'maps_done'; count: number; cached: boolean; demo: boolean }
  | { type: 'analyzing'; index: number; total: number; name: string }
  | { type: 'analyzed'; lead: ScoredLead }
  | { type: 'scoring_done' }
  | { type: 'messages_done'; leads: ScoredLead[] }
  | { type: 'done'; creditsUsed: number; demo: boolean }
  | { type: 'error'; message: string; recoverable: boolean };

export interface SearchJobSnapshot {
  id: string;
  status: 'running' | 'done' | 'error';
  parsed?: ParsedQuery;
  leads: ScoredLead[];
  events: SearchStreamEvent[];
  creditsUsed: number;
  demo: boolean;
  error?: string;
}

export interface SavedSearchHistoryItem {
  id: string;
  query: string;
  service: ServiceKey;
  createdAt: string;
  count: number;
  demo: boolean;
  leads: ScoredLead[];
}
