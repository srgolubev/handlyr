import 'server-only';
import { AiError } from './aiError';
import type { AiModel } from './aiModels';
import {
  bookingErrors, confirmation, endFrom, firstNameOf, isUsPhone, matchRequests, nameOf, type BookingForm, type JobberRequest,
} from './bookingForm';
import { addressOf, partsOf, readBusy } from './calendar';
import { formatPhone, normalizePhone } from './contacts';
import { extractBooking, type Extracted } from './draft';
import { JobberError, jobber } from './jobberApi';
import type { Lead } from './leads';
import { readSchedule } from './scheduleStore';
import { fits, inHours, nyDate, nyMoment, nyTime } from './slots';
import { drivesFor } from './travel';

// Fills the booking form. Only reads: nothing changes in Jobber and nothing is sent.

const DAY = 24 * 60 * 60_000;
const DAY_MINUTES = 24 * 60;
const AROUND = 7 * DAY;
const BUDGET = 10_000;
const MAX_PAGES = 5;

export interface BookingDraft {
  form: BookingForm;
  requests: JobberRequest[];
  /** What is wrong with the time. */
  warning: string;
  /** What couldn't be loaded. */
  problems: string[];
  /** Length of a new visit, in minutes. */
  duration: number;
}

interface Page {
  requests: {
    nodes: {
      id: string; title: string | null; createdAt: string;
      client: { id: string; name: string | null; phones: { number: string; normalizedPhoneNumber: string | null }[] } | null;
    }[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

const query = (from: number) => `query ReadRequests($after: String) {
  requests(first: 50, after: $after, filter: { createdAt: { after: "${new Date(from).toISOString()}" } }) {
    nodes { id title createdAt client { id name phones { number normalizedPhoneNumber } } }
    pageInfo { hasNextPage endCursor }
  }
}`;

/** Requests created within a week of the lead. Throws rather than return a part: a missed one means a second client. */
async function readRequests(lead: Lead): Promise<JobberRequest[]> {
  const deadline = Date.now() + BUDGET;
  const created = Date.parse(lead.createdAt);
  const found: JobberRequest[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { requests }: Page = await jobber<Page>(query(created - AROUND), { after }, Math.max(0, deadline - Date.now()));
    for (const { id, title, createdAt, client } of requests.nodes) {
      const away = Math.abs(Date.parse(createdAt) - created);
      if (!client || !(away <= AROUND)) continue;
      const phones = client.phones.map((p) => p.normalizedPhoneNumber || p.number);
      found.push({ id, clientId: client.id, name: client.name ?? '', phones, title: title ?? '', createdAt });
    }
    if (!requests.pageInfo.hasNextPage) return found;
    after = requests.pageInfo.endCursor;
  }
  throw new JobberError('В Jobber слишком много заявок');
}

// The class only: a message may quote names or addresses.
const logFailure = (what: string, e: unknown) => console.error(`Booking form: ${what}`, (e as Error)?.constructor?.name);

/** What is wrong with the chosen time, for the owner. Empty when it's free, or not chosen yet. Never throws. */
export async function checkTime(f: BookingForm): Promise<string> {
  const errors = bookingErrors(f);
  if (errors.start || errors.end) return '';
  const [start, end] = [nyMoment(f.start)!, nyMoment(f.end)!];
  const found = start <= Date.now() ? ['Это время уже прошло.'] : [];
  try {
    const schedule = await readSchedule();
    if (!inHours({ start, end }, schedule, f.zip)) found.push('Время вне ваших рабочих часов.');
    const busy = await readBusy(nyTime(nyDate(start), 0), nyTime(nyDate(end - 1), DAY_MINUTES));
    const place = addressOf({ street1: f.street, city: f.city, province: f.state, postalCode: f.zip });
    // Drives are looked up by these very objects, so fits gets the same ones.
    const drive = await drivesFor(busy, place, schedule.unknownTravel, Date.now());
    found.push({ ok: '', overlap: 'Пересекается с другим визитом', travel: 'Мало времени на дорогу' }[fits({ start, end }, busy, schedule, drive)]);
  } catch (e) {
    logFailure('calendar not read', e);
    found.push('Не удалось проверить расписание Jobber.');
  }
  return found.filter(Boolean).join(' ');
}

const PLACE = ['street', 'apt', 'city', 'state', 'zip'] as const;
type Place = Pick<BookingForm, (typeof PLACE)[number]>;

const SHORT: Record<string, string> = {
  street: 'st', avenue: 'ave', av: 'ave', road: 'rd', boulevard: 'blvd', drive: 'dr', place: 'pl', court: 'ct', lane: 'ln', parkway: 'pkwy',
  terrace: 'ter', highway: 'hwy', square: 'sq', north: 'n', south: 's', east: 'e', west: 'w',
};
/** A street to compare: "5 East Example Street" and "5 E. Example St" are the same. */
export const plainStreet = (street: string) =>
  street.toLowerCase().replace(/[.,]/g, ' ').trim().split(/\s+/).map((word) => SHORT[word] ?? word).join(' ');

/** The address from the chat, completed from the lead when they don't contradict each other. */
function mergePlaces(said: Place, known: Place): Place {
  const differ = (a: string, b: string) => a !== '' && b !== '' && a.toLowerCase() !== b.toLowerCase();
  const other = differ(plainStreet(said.street), plainStreet(known.street)) || differ(said.city, known.city)
    || differ(said.state, known.state) || differ(said.zip.slice(0, 5), known.zip);
  if (other) return said;
  return Object.fromEntries(PLACE.map((key) => [key, said[key] || known[key]])) as unknown as Place;
}

const NOTHING: Extracted = { name: '', phone: '', street: '', apt: '', city: '', state: '', zip: '', start: '', title: '', notes: '' };

/** The form for a lead. An unfinished booking opens as it was saved. */
export async function draftBooking(lead: Lead, model: AiModel): Promise<BookingDraft> {
  const saved = lead.booking?.form;
  const problems: string[] = [];
  const [said, requests, { duration }] = await Promise.all([
    saved ? NOTHING : extractBooking(lead, model).catch((e) => {
      if (!(e instanceof AiError)) throw e;
      problems.push(`ИИ не заполнил форму: ${e.message}.`);
      return NOTHING;
    }),
    readRequests(lead).catch((e) => {
      logFailure('requests not read', e);
      problems.push('Заявки Jobber не загрузились. Откройте форму ещё раз, чтобы не создать клиента повторно.');
      return null;
    }),
    readSchedule(),
  ]);
  const { list, chosen } = matchRequests(lead, requests ?? []);
  if (saved) {
    const form = { ...saved, phone: formatPhone(saved.phone) };
    // A visit that is in the calendar, or may be, would overlap with itself.
    const warning = lead.booking?.visitId || lead.booking?.pending === 'visit' ? '' : await checkTime(form);
    return { form, requests: list, warning, problems, duration };
  }
  // Without any request it's a new client. Otherwise, or when they are unknown, the owner says so.
  const requestId = chosen || (requests?.length === 0 ? '' : null);
  const name = said.name || nameOf(lead);
  const phone = said.phone || lead.phone;
  const form: BookingForm = {
    ...said, ...mergePlaces(said, partsOf(lead.address)),
    name, phone: isUsPhone(phone) ? formatPhone(normalizePhone(phone)) : phone,
    end: endFrom(said.start, duration), requestId, message: confirmation(firstNameOf(name), said.start).en,
  };
  return { form, requests: list, warning: await checkTime(form), problems, duration };
}
