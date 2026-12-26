import 'server-only';
import { jsonFile } from './jsonFile';
import { nyDate, type Busy, type Drive } from './slots';

// Google Routes API: https://developers.google.com/maps/documentation/routes

const API = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const MONTHLY_CAP = 4500;
const BUDGET = 3000;
const CACHE_SIZE = 500;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

interface Usage { month: string; requests: number }
const usage = jsonFile<Usage>('travel-usage.json', () => ({ month: '', requests: 0 }));

// Shared through globalThis for the same reason as the queues in jsonFile.
const shared = globalThis as typeof globalThis & { __adminDrives?: Map<string, { minutes: number; until: number }> };
const cache = (shared.__adminDrives ??= new Map());

type Way = Parameters<Drive>[1];
interface Trip {
  origin: string;
  destination: string;
  departure: number;
  /** The answers this request is for. */
  visits: [Busy, Way][];
}

/** The five digits of a place that is only a ZIP code. */
const zipOf = (place = '') => /^(\d{5})(-\d{4})?$/.exec(place.trim())?.[1];

const addressOf = (place = '') => (zipOf(place) ? `${place.trim()}, USA` : place.trim());

/** Counts requests before they are sent. Returns how many of `wanted` the month still allows. */
function reserve(wanted: number, now: number): Promise<number> {
  return usage.locked(async () => {
    const stored = await usage.read();
    const month = nyDate(now).slice(0, 7);
    const used = stored.month === month ? stored.requests : 0;
    const granted = Math.max(0, Math.min(wanted, MONTHLY_CAP - used));
    if (granted) await usage.write({ month, requests: used + granted });
    return granted;
  });
}

/** Minutes of driving in bad traffic, or null when Google gave no answer. */
async function ask(trip: Trip, key: string, signal: AbortSignal): Promise<number | null> {
  let status = 0;
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.duration,fallbackInfo', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { address: trip.origin },
        destination: { address: trip.destination },
        departureTime: new Date(trip.departure).toISOString(),
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE_OPTIMAL',
        trafficModel: 'PESSIMISTIC',
      }),
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    status = res.status;
    if (res.ok) {
      const body = await res.json();
      // A fallback route may ignore traffic, so its time can be far too short.
      if (body?.fallbackInfo) {
        console.error('Google Routes: fallback route ignored');
        return null;
      }
      const duration: unknown = body?.routes?.[0]?.duration; // "2430s"
      const seconds = typeof duration === 'string' ? /^(\d+(?:\.\d+)?)s$/.exec(duration)?.[1] : undefined;
      const minutes = Math.ceil(Number(seconds) / 60);
      if (Number.isFinite(minutes)) return minutes;
    }
  } catch {
    // Logged below: the error may quote the request, which holds addresses.
  }
  console.error('Google Routes:', status);
  return null;
}

/**
 * Asks Google ahead for the drives between the visits and `place`, all at once and for 3 seconds
 * at most. A drive without an answer takes `unknown` minutes. Never throws.
 */
export async function drivesFor(busy: Busy[], place: string, unknown: number, now: number): Promise<Drive> {
  const found = { from: new Map<Busy, number>(), to: new Map<Busy, number>() };
  const lead = addressOf(place);
  const today = nyDate(now);
  const trips = new Map<string, Trip>();

  for (const visit of busy) {
    const there = addressOf(visit.place);
    if (!lead || !there || visit.allDay) continue;
    // A ZIP code is an area: from it to itself Google answers about zero.
    if (zipOf(place) && zipOf(place) === zipOf(visit.place)) continue;
    if (visit.start - now > 7 * DAY || (visit.end < now && nyDate(visit.end) !== today)) continue;
    for (const way of ['from', 'to'] as const) {
      const origin = way === 'from' ? there : lead;
      const destination = way === 'from' ? lead : there;
      // Google refuses a past departure, so "now" is a minute ahead.
      const departure = Math.max(way === 'from' ? visit.end : visit.start - HOUR, now + MINUTE);
      const id = JSON.stringify([origin, destination, Math.floor(departure / HOUR)]);
      const known = cache.get(id);
      if (known && known.until > now) {
        found[way].set(visit, known.minutes);
        continue;
      }
      const trip = trips.get(id) ?? { origin, destination, departure, visits: [] };
      trip.visits.push([visit, way]);
      trips.set(id, trip);
    }
  }

  const key = process.env.GOOGLE_ROUTES_API_KEY;
  if (key && trips.size) {
    const signal = AbortSignal.timeout(BUDGET);
    const work = async () => {
      const granted = await reserve(trips.size, now);
      if (granted < trips.size) console.error('Google Routes: monthly limit reached');
      if (signal.aborted) return;
      await Promise.all([...trips].slice(0, granted).map(async ([id, trip]) => {
        const minutes = await ask(trip, key, signal);
        if (minutes === null) return;
        cache.delete(id);
        cache.set(id, { minutes, until: now + DAY });
        if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
        for (const [visit, way] of trip.visits) found[way].set(visit, minutes);
      }));
    };
    await new Promise<void>((done) => {
      signal.addEventListener('abort', () => done(), { once: true });
      work().catch(() => console.error('Google Routes: usage file failed')).finally(done);
    });
  }

  // A copy: an answer that arrives late must not change what was already offered.
  const answers = { from: new Map(found.from), to: new Map(found.to) };
  return (visit, way) => answers[way].get(visit) ?? unknown;
}
