import type { SocialPlatform } from '../adapters';

export type SupportedExportPlatform = 'instagram' | 'facebook' | 'linkedin' | 'x';
export type PublicLookupPlatform = 'github' | 'bluesky';

export interface ParsedSocialProfile {
  platform: SocialPlatform;
  handle: string;
  displayName: string;
  url: string;
  email?: string;
  company?: string;
  position?: string;
  sourceFile?: string;
}

export interface SocialExportParseResult {
  profiles: ParsedSocialProfile[];
  warnings: string[];
  detectedPlatforms: SocialPlatform[];
}

export interface PublicSocialProfile {
  platform: PublicLookupPlatform;
  handle: string;
  displayName: string;
  url: string;
  bio: string;
  company: string;
  avatarUrl: string | null;
}

export type SocialMatchReason =
  | 'exact-url'
  | 'exact-handle'
  | 'exact-email'
  | 'exact-name'
  | 'handle-name'
  | 'fuzzy-name';

export interface SocialMatchSuggestion {
  id: string;
  contactId: string;
  profile: ParsedSocialProfile;
  score: number;
  reason: SocialMatchReason;
  reasonLabel: string;
}
