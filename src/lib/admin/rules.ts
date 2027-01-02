// How Claude should answer for each business. Shared by the settings page and the API.
import type { Lead } from './leads';

export const PROFILES = [
  { id: 'handlyr', name: 'Handlyr', match: /handlyr/i },
  { id: 'computer', name: 'Computer Solutions', match: /computer solutions/i },
] as const;
export type ProfileId = (typeof PROFILES)[number]['id'];

export const RULE_FIELDS = ['how', 'prices', 'notOffered', 'decline', 'facts'] as const;
export type Rules = Record<(typeof RULE_FIELDS)[number], string>;
export const RULE_MAX = 10_000;

export interface SavedRules {
  current: Rules;
  /** The version before the last save. */
  previous?: Rules;
  /** Trial mode: Claude writes down a reply to each new lead without sending it. */
  trial?: boolean;
  /** Automatic replies, only to leads created after this moment. Missing when they are off. */
  autoSince?: string;
}
export type Settings = Record<ProfileId, SavedRules>;

export const TRY_MAX_MESSAGES = 20;
export const TRY_MAX_TEXT = 2000;

/** Reads rules from a request. Null when a field is missing or too long. */
export function parseRules(v: unknown): Rules | null {
  const raw = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const fields = RULE_FIELDS.map((f) => [f, raw[f]] as const);
  if (!fields.every(([, text]) => typeof text === 'string' && text.length <= RULE_MAX)) return null;
  return Object.fromEntries(fields.map(([f, text]) => [f, (text as string).trim()])) as Rules;
}

export const emptyRules = (): Rules => ({ how: '', prices: '', notOffered: '', decline: '', facts: '' });

/** Without the main instruction Claude would have to guess how the business works. */
export const isReady = (r: Rules) => r.how.trim() !== '';

export const profileName = (id: ProfileId) => PROFILES.find((p) => p.id === id)!.name;

/** The business a lead came to. */
export const profileOf = (l: Lead): ProfileId | undefined => PROFILES.find((p) => p.match.test(l.business ?? ''))?.id;

export const COMPUTER_JOB = /computer|laptop|network|data recovery|printer/i;

/** Whose rules to answer by. Undefined means the owner has to choose. */
export function rulesFor(l: Lead): ProfileId | undefined {
  if (l.rules) return l.rules;
  const profile = profileOf(l);
  // Thumbtack sometimes brings a computer job to the handyman profile.
  return profile === 'handlyr' && COMPUTER_JOB.test(l.category) ? undefined : profile;
}
