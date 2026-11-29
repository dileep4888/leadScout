export type {
  Confidence,
  LeadStatus,
  MessageLanguage,
  MessageTone,
  ParsedQuery,
  SavedSearchHistoryItem,
  ScoredLead,
  ScoreBreakdownItem,
  ScoringRuleDoc,
  SearchJobSnapshot,
  SearchStreamEvent,
  SenderProfile,
  ServiceKey,
  WebsiteCheck,
} from '../../src/types/leadscout.ts';

export interface RawMapLead {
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
  isDemo?: boolean;
  presetCheck?: import('../../src/types/leadscout.ts').WebsiteCheck;
}
