import 'server-only';
import { JobberError, jobber, jobberReady } from './jobberApi';
import type { Lead } from './leads';
import { readSchedule } from './scheduleStore';
import { freeSlots, nyDate, nyTime, type Busy, type Slot } from './slots';
import { drivesFor } from './travel';

// The owner's Jobber calendar. Titles, clients and notes are never asked for.

const BUDGET = 3000;
const MAX_PAGES = 5;
const DAY_MINUTES = 24 * 60;
/** How long an item without an end is taken to last. */
const NO_END = 2 * 60 * 60_000;
/** A part of an address that is inside a building, not a street or a city. "5 Example St 2nd Floor" is a street. */
const UNIT = /^(#|(apt|apartment|unit|suite|ste|floor|fl)(?![a-z]))|^(?!\d[\d-]*[a-z]?\s+(?!(floor|fl)\b)).*\b(floor|fl)\.?$/i;
/** All-day notes about money. They don't take up time. */
const REMINDERS = ['InvoiceReminder', 'QuoteReminder'];

interface Item {
  __typename: string;
  /** Of a visit only. */
  id?: string;
  startAt: string | null;
  endAt: string | null;
  allDay: boolean;
  property?: Property | null;
  visitProperty?: Property | null;
}
interface Address { street1: string | null; city: string | null; province: string | null; postalCode: string | null }
interface Property { address: Address | null }
interface Page {
  scheduledItems: { nodes: Item[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
}

// The range is written into the query, so only the cursor needs a declared type.
// Visit.property is non-null and the others aren't, so GraphQL wants another name for it.
const query = (from: number, to: number) => `query ReadCalendar($after: String) {
  scheduledItems(first: 100, after: $after, filter: {
    occursWithin: { startAt: "${new Date(from).toISOString()}", endAt: "${new Date(to).toISOString()}" }, includeUnassigned: true
  }) {
    nodes {
      __typename startAt endAt allDay
      ... on Visit { id visitProperty: property { ...Place } }
      ... on Assessment { property { ...Place } }
      ... on Task { property { ...Place } }
      ... on Event { property { ...Place } }
    }
    pageInfo { hasNextPage endCursor }
  }
}
fragment Place on Property { address { street1 city province postalCode } }`;

/**
 * The address for Google: the bare ZIP code without a street. A street with neither a city nor a
 * ZIP code could be anywhere, so that is empty.
 */
export function addressOf(a: Address | null | undefined): string {
  const [street, city, province, zip] = [a?.street1, a?.city, a?.province, a?.postalCode].map((part) => part?.trim() ?? '');
  if (!street) return zip;
  if (!city && !zip) return '';
  return [street, city, [province, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

function busyFrom(item: Item): Busy | null {
  const start = Date.parse(item.startAt ?? '');
  if (REMINDERS.includes(item.__typename) || Number.isNaN(start)) return null;
  const stop = Date.parse(item.endAt ?? '');
  // A taken time must not look free: without an end, an all-day item still covers its day.
  const end = Number.isNaN(stop) ? start + (item.allDay ? 0 : NO_END) : Math.max(start, stop);
  const place = addressOf((item.visitProperty ?? item.property)?.address);
  return {
    start, end, place, ...(item.allDay && { allDay: true }),
    ...(item.id && !Number.isNaN(stop) && { visitId: item.id }), // a made-up end says nothing about the visit
  };
}

/** Everything in the calendar between two moments. Throws rather than return a part of it. */
export async function readBusy(from: number, to: number): Promise<Busy[]> {
  const deadline = Date.now() + BUDGET;
  const busy: Busy[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { scheduledItems }: Page = await jobber<Page>(query(from, to), { after }, Math.max(0, deadline - Date.now()));
    busy.push(...scheduledItems.nodes.map(busyFrom).filter((b) => b !== null));
    if (!scheduledItems.pageInfo.hasNextPage) return busy;
    after = scheduledItems.pageInfo.endCursor;
  }
  throw new JobberError('В календаре Jobber слишком много записей');
}

/** The parts of a lead's address. Thumbtack joins street, apartment, city and "state ZIP"; any may be missing. */
export function partsOf(address: string) {
  const zip = /\b(\d{5})(-\d{4})?$/.exec(address)?.[1] ?? '';
  const parts = address.split(', ');
  const isState = (part: string) => /^([A-Z]{2}|([A-Z]{2} )?\d{5}(-\d{4})?)?$/.test(part);
  const state = /^[A-Z]{2}(?= |$)/.exec(parts.findLast(isState) ?? '')?.[0] ?? '';
  const beforeState = parts.filter((part) => !isState(part));
  const [first = '', ...rest] = beforeState;
  // A street starts the address: it has a house number, or a city follows it.
  const hasStreet = !UNIT.test(first) && (rest.some((part) => !UNIT.test(part)) || /\d/.test(first));
  const others = hasStreet ? rest : beforeState;
  const city = others.findLast((part) => !UNIT.test(part)) ?? '';
  return { street: hasStreet ? first : '', apt: others.filter((part) => part !== city).join(', '), city, state, zip };
}

/** Where the customer is: `place` for driving, `zip` for the working hours. */
export function placeOf(lead: Lead): { place: string; zip: string } {
  const { street, city, zip } = partsOf(lead.address);
  if (!street) return { place: zip, zip };
  return { place: city || zip ? lead.address : '', zip };
}

/** Start times that are free for this customer, and what takes up the rest. Null when the calendar isn't known. Never throws. */
export async function readTimes(lead: Lead): Promise<{ slots: Slot[]; busy: Busy[] } | null> {
  try {
    if (!(await jobberReady())) return null;
    const schedule = await readSchedule();
    const now = Date.now();
    const today = nyDate(now);
    const busy = await readBusy(nyTime(today, 0), nyTime(today, (schedule.horizonDays + 1) * DAY_MINUTES));
    const { place, zip } = placeOf(lead);
    // Drives are looked up by these very objects, so freeSlots gets the same ones.
    const drive = await drivesFor(busy, place, schedule.unknownTravel, now);
    return { slots: freeSlots(busy, schedule, zip, now, drive), busy };
  } catch (e) {
    // The class and status only: a message may quote names or addresses.
    const what = e instanceof JobberError ? ['JobberError', e.status] : [(e as Error)?.constructor?.name];
    console.error('Jobber calendar: not read', ...what);
    return null;
  }
}

export const freeTimes = async (lead: Lead): Promise<Slot[] | null> => (await readTimes(lead))?.slots ?? null;
