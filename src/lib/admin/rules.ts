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
}
export type Settings = Record<ProfileId, SavedRules>;

export const emptyRules = (): Rules => ({ how: '', prices: '', notOffered: '', decline: '', facts: '' });

/** Without the main instruction Claude would have to guess how the business works. */
export const isReady = (r: Rules) => r.how.trim() !== '';

export const profileName = (id: ProfileId) => PROFILES.find((p) => p.id === id)!.name;

/** The business a lead came to. */
export const profileOf = (l: Lead): ProfileId | undefined => PROFILES.find((p) => p.match.test(l.business ?? ''))?.id;

const COMPUTER_JOB = /computer|laptop|network|data recovery|printer/i;

/** Whose rules to answer by. Undefined means the owner has to choose. */
export function rulesFor(l: Lead): ProfileId | undefined {
  if (l.rules) return l.rules;
  const profile = profileOf(l);
  // Thumbtack sometimes brings a computer job to the handyman profile.
  return profile === 'handlyr' && COMPUTER_JOB.test(l.category) ? undefined : profile;
}
