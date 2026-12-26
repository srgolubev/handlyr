// When visits can be offered. Shared by the settings page and the API.

/** Minutes from midnight, New York time. A visit must end by `to`. */
export interface Hours { from: number; to: number }

export interface Schedule {
  /** Monday to Wednesday. */
  early: Hours;
  /** Monday to Wednesday, for a customer in one of `nearbyZips`. */
  nearby: Hours;
  /** Thursday to Sunday. */
  late: Hours;
  nearbyZips: string[];
  /** Minutes added to each drive. */
  parking: number;
  /** Minutes of driving when it can't be calculated. */
  unknownTravel: number;
  /** Length of a new visit, in minutes. */
  duration: number;
  /** Minutes from now to the earliest offer. */
  notice: number;
  /** Days from today to the latest offer. */
  horizonDays: number;
  /** Whether automatic replies offer times too, not only drafts and trial mode. */
  autoOffers: boolean;
}

export const DEFAULT_SCHEDULE: Schedule = {
  early: { from: 10 * 60, to: 18 * 60 },
  nearby: { from: 9 * 60 + 30, to: 18 * 60 + 30 },
  late: { from: 9 * 60, to: 19 * 60 },
  nearbyZips: ['11375', '11374', '11415'],
  parking: 15,
  unknownTravel: 60,
  duration: 120,
  notice: 180,
  horizonDays: 14,
  autoOffers: false,
};

const DAY = 24 * 60;
const MAX_ZIPS = 50;

const whole = (v: unknown, min: number, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

const object = (v: unknown) => (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;

function parseHours(v: unknown): Hours | null {
  const { from, to } = object(v);
  return whole(from, 0, DAY) && whole(to, 0, DAY) && from < to ? { from, to } : null;
}

/** Reads settings from a request. Null when a field is missing or out of range. */
export function parseSchedule(v: unknown): Schedule | null {
  const raw = object(v);
  const early = parseHours(raw.early);
  const nearby = parseHours(raw.nearby);
  const late = parseHours(raw.late);
  const { nearbyZips, parking, unknownTravel, duration, notice, horizonDays, autoOffers = false } = raw;
  if (!early || !nearby || !late) return null;
  if (!Array.isArray(nearbyZips) || nearbyZips.length > MAX_ZIPS || !nearbyZips.every((z) => typeof z === 'string' && /^\d{5}$/.test(z))) return null;
  if (!whole(parking, 0, DAY) || !whole(unknownTravel, 0, DAY) || !whole(notice, 0, DAY)) return null;
  if (!whole(duration, 30, 720) || !whole(horizonDays, 1, 60) || typeof autoOffers !== 'boolean') return null;
  return { early, nearby, late, nearbyZips, parking, unknownTravel, duration, notice, horizonDays, autoOffers };
}
