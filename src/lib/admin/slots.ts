// Free visit times: the calendar, driving and working hours. All days are New York days.
import type { Hours, Schedule } from './schedule';

/** Something in the calendar. Times in ms. */
export interface Busy { start: number; end: number; allDay?: boolean; place?: string; visitId?: string }
/** Minutes of driving, without parking: 'from' the visit to the customer, or 'to' the visit. */
export type Drive = (visit: Busy, way: 'from' | 'to') => number;
export interface Slot { start: number; end: number }

const MINUTE = 60_000;
const STEP = 30;

const wall = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** The New York clock at a moment, written as if it were UTC. */
function nyClock(at: number): number {
  const p = Object.fromEntries(wall.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

const dateOf = (utc: number) => new Date(utc).toISOString().slice(0, 10);
export const nyDate = (at: number) => dateOf(nyClock(at));
/** The New York time at a moment, as 2026-12-29T10:00. */
export const nyLocal = (at: number) => new Date(nyClock(at)).toISOString().slice(0, 16);

/** The moment of a New York date (YYYY-MM-DD) and minutes from its midnight. */
export function nyTime(date: string, minutes: number): number {
  const guess = Date.parse(`${date}T00:00:00Z`) + minutes * MINUTE;
  const offset = (at: number) => nyClock(at) - at;
  return guess - offset(guess - offset(guess));
}

/** The moment of a New York time such as 2026-12-29T10:00. Null when there is no such time. */
export function nyMoment(local: string): number | null {
  const [, date, hours, minutes] = /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)$/.exec(local) ?? [];
  if (!date || Number.isNaN(Date.parse(date))) return null;
  const at = nyTime(date, Number(hours) * 60 + Number(minutes));
  return nyLocal(at) === local ? at : null;
}

/** The New York days something touches, the first and the last. */
const daysOf = ({ start, end }: Slot) => [nyDate(start), nyDate(Math.max(start, end - 1))];

/** Whether a time is clear of the calendar, with room to drive. Ignores working hours and notice. */
export function fits(slot: Slot, busy: Busy[], s: Schedule, drive: Drive): 'ok' | 'overlap' | 'travel' {
  const [first, last] = daysOf(slot);
  const sameDay = (b: Busy) => { const [from, to] = daysOf(b); return from <= last && to >= first; };
  if (busy.some((b) => (b.allDay ? sameDay(b) : b.start < slot.end && b.end > slot.start))) return 'overlap';
  const timed = busy.filter((b) => !b.allDay);
  const before = timed.filter((b) => b.end <= slot.start && nyDate(b.end) === first);
  const after = timed.filter((b) => b.start >= slot.end && nyDate(b.start) === last);
  const lastEnd = Math.max(...before.map((b) => b.end));
  const nextStart = Math.min(...after.map((b) => b.start));
  const short = (visit: Busy, way: 'from' | 'to', gap: number) => !(gap >= (drive(visit, way) + s.parking) * MINUTE); // NaN is not enough
  if (before.some((b) => b.end === lastEnd && short(b, 'from', slot.start - b.end))) return 'travel';
  if (after.some((b) => b.start === nextStart && short(b, 'to', b.start - slot.end))) return 'travel';
  return 'ok';
}

function hoursFor(date: string, s: Schedule, zip: string): Hours {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 is Sunday
  if (weekday < 1 || weekday > 3) return s.late;
  return s.nearbyZips.includes(zip.trim().slice(0, 5)) ? s.nearby : s.early;
}

/** Whether a visit is within the working hours of its day. */
export function inHours({ start, end }: Slot, s: Schedule, zip: string): boolean {
  const date = nyDate(start);
  const { from, to } = hoursFor(date, s, zip);
  return start >= nyTime(date, from) && end <= nyTime(date, to);
}

/** Start times to offer a customer, earliest first. */
export function freeSlots(busy: Busy[], s: Schedule, zip: string, now: number, drive: Drive): Slot[] {
  const today = Date.parse(`${nyDate(now)}T00:00:00Z`);
  const free: Slot[] = [];
  for (let day = 0; day <= s.horizonDays; day++) {
    const date = dateOf(today + day * 24 * 60 * MINUTE);
    const { from, to } = hoursFor(date, s, zip);
    for (let minutes = from; minutes + s.duration <= to; minutes += STEP) {
      const start = nyTime(date, minutes);
      const slot = { start, end: start + s.duration * MINUTE };
      if (start >= now + s.notice * MINUTE && fits(slot, busy, s, drive) === 'ok') free.push(slot);
    }
  }
  return free;
}
