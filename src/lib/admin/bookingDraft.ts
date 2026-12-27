import 'server-only';
import { AiError } from './aiError';
import type { AiModel } from './aiModels';
import {
  AROUND, bookingErrors, confirmation, endFrom, fillFrom, fixedFields, foreignPhones, isUsPhone, matchRequests, nameOf,
  type BookingForm, type Card, type Choice, type JobberClient, type JobberRequest, type Said,
} from './bookingForm';
import { addressOf, partsOf, readBusy } from './calendar';
import { formatPhone, normalizePhone } from './contacts';
import { extractBooking, type Extracted } from './draft';
import { JobberError, jobber } from './jobberApi';
import type { Lead } from './leads';
import { readLeads } from './leadStore';
import { fillPlace, placeFromJobber, samePlace, sameText, tidyPlace, type JobberAddress, type Place } from './place';
import { rulesFor } from './rules';
import { LABOR, lineFrom, linesOf, type Service } from './services';
import { readSchedule } from './scheduleStore';
import { fits, inHours, nyDate, nyMoment, nyTime } from './slots';
import { drivesFor } from './travel';

// Fills the booking form. Only reads: nothing changes in Jobber and nothing is sent.

const DAY_MINUTES = 24 * 60;
const BUDGET = 10_000;
const MAX_PAGES = 5;

export interface BookingDraft {
  form: BookingForm;
  requests: JobberRequest[];
  /** Other clients with the customer's name. */
  clients: JobberClient[];
  /** What the address and phone were filled from, for when the owner chooses another client. Null when that isn't known. */
  said: Said | null;
  /** The request was chosen here, and somebody else has the same name. */
  namesake: boolean;
  /** What is wrong with the time. */
  warning: string;
  /** What couldn't be loaded. */
  problems: string[];
  /** What can be added to the job. */
  services: Service[];
  /** Jobber didn't give its catalog: there is only the usual service. */
  noCatalog: boolean;
  /** Length of a new visit, in minutes. */
  duration: number;
  /** The AI guessed that length. */
  estimated: boolean;
}

interface JobberCard {
  id: string;
  name: string | null;
  phones: { number: string; normalizedPhoneNumber: string | null }[];
  clientProperties: { nodes: { address: JobberAddress | null }[]; pageInfo: { hasNextPage: boolean } };
}

interface Page {
  requests: {
    nodes: {
      id: string; title: string | null; createdAt: string;
      client: JobberCard | null;
    }[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

const card = (addresses: number) => `id name phones { number normalizedPhoneNumber }
      clientProperties(first: ${addresses}) { nodes { address { street1 street2 city province postalCode } } pageInfo { hasNextPage } }`;

const query = (from: number, to: number) => `query ReadRequests($after: String) {
  requests(first: 50, after: $after, filter: { createdAt: { after: "${new Date(from).toISOString()}", before: "${new Date(to).toISOString()}" } }) {
    nodes { id title createdAt client { ${card(10)} } }
    pageInfo { hasNextPage endCursor }
  }
}`;
/** The search is free text and brings more than the name. */
const FIND_CLIENTS = `query ReadClients($name: String!) {
  clients(first: 50, searchTerm: $name) { nodes { ${card(20)} } pageInfo { hasNextPage } }
}`;

/** `thumbtack` are the numbers Thumbtack gave, for this lead or another. */
function readCard({ name, phones: all, clientProperties: { nodes, pageInfo } }: JobberCard, thumbtack: Set<string>): Card {
  const phones = all.map((p) => p.normalizedPhoneNumber || p.number);
  const places = nodes.flatMap(({ address }) => (address?.street1?.trim() ? [placeFromJobber(address)] : []));
  return {
    name: name ?? '', phones, own: phones.map(normalizePhone).filter((p) => isUsPhone(p) && !thumbtack.has(p)), more: pageInfo.hasNextPage,
    places: places.filter((p, i) => places.findIndex((other) => samePlace(p, other)) === i),
  };
}

/** Requests created within a week of the lead. Throws rather than return a part: a missed one means a second client. */
async function readRequests(lead: Lead, thumbtack: Set<string>): Promise<JobberRequest[]> {
  const deadline = Date.now() + BUDGET;
  const created = Date.parse(lead.createdAt);
  const found: JobberRequest[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { requests }: Page = await jobber<Page>(query(created - AROUND, created + AROUND), { after }, Math.max(0, deadline - Date.now()));
    for (const { id, title, createdAt, client } of requests.nodes) {
      const away = Math.abs(Date.parse(createdAt) - created);
      if (!client || !(away <= AROUND)) continue;
      found.push({ id, clientId: client.id, ...readCard(client, thumbtack), title: title ?? '', createdAt });
    }
    if (!requests.pageInfo.hasNextPage) return found;
    after = requests.pageInfo.endCursor;
  }
  throw new JobberError('В Jobber слишком много заявок');
}

/** Clients with exactly this name. `all` is false when there may be more of them. */
async function readClients(name: string, thumbtack: Set<string>): Promise<{ found: JobberClient[]; all: boolean }> {
  type Found = { clients: { nodes: JobberCard[]; pageInfo: { hasNextPage: boolean } } };
  const { clients } = await jobber<Found>(FIND_CLIENTS, { name }, BUDGET);
  const found = clients.nodes.filter((c) => sameText(c.name ?? '') === sameText(name)).map((c) => ({ id: c.id, ...readCard(c, thumbtack) }));
  return { found, all: !clients.pageInfo.hasNextPage };
}

const READ_SERVICES = `query ReadServices {
  products(first: 100) { nodes { name description category defaultUnitCost taxable visible } }
}`;
/** The catalog by name, without what the owner has put away. */
async function readServices(): Promise<Service[]> {
  type Product = { name: string; description: string | null; category: string; defaultUnitCost: number; taxable: boolean | null; visible: boolean | null };
  const { products } = await jobber<{ products: { nodes: Product[] } }>(READ_SERVICES, {}, BUDGET);
  return products.nodes.filter((p) => p.visible !== false && p.name.trim()).map((p): Service => ({
    name: p.name.trim(), description: p.description ?? '', category: p.category === 'PRODUCT' ? 'PRODUCT' : 'SERVICE', taxable: p.taxable === true, price: p.defaultUnitCost,
  })).sort((a, b) => a.name.localeCompare(b.name));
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

const NOTHING: Extracted = { name: '', phone: '', street: '', apt: '', city: '', state: '', zip: '', start: '', title: '', notes: '', hours: 0, minutes: 0 };
const placeOf = ({ street, apt, city, state, zip }: Place): Place => ({ street, apt, city, state, zip });

/** The form for a lead. An unfinished booking opens as it was saved. */
export async function draftBooking(lead: Lead, model: AiModel): Promise<BookingDraft> {
  const saved = lead.booking?.form;
  const problems: string[] = [];
  const thumbtack = foreignPhones(lead, (await readLeads('production')).leads).add(normalizePhone(lead.phone));
  let chatRead = !saved;
  const [got, requests, schedule, catalog] = await Promise.all([
    saved ? NOTHING : extractBooking(lead, model).catch((e) => {
      if (!(e instanceof AiError)) throw e;
      problems.push(`ИИ не заполнил форму: ${e.message}.`);
      chatRead = false;
      return NOTHING;
    }),
    readRequests(lead, thumbtack).catch((e) => {
      logFailure('requests not read', e);
      problems.push('Заявки Jobber не загрузились. Откройте форму ещё раз, чтобы не создать клиента повторно.');
      return null;
    }),
    readSchedule(),
    readServices().catch((e) => {
      logFailure('services not read', e);
      return null;
    }),
  ]);
  const labor = catalog?.find((s) => sameText(s.name) === sameText(LABOR.name)) ?? LABOR;
  // The usual one goes first.
  const services = [labor, ...(catalog ?? []).filter((s) => s !== labor)];
  const offered = { services, noCatalog: catalog === null };
  const name = saved?.name || got.name || nameOf(lead);
  const { found, all } = name ? await readClients(name, thumbtack).catch((e) => {
    logFailure('clients not read', e);
    problems.push('Клиенты Jobber не загрузились. Откройте форму ещё раз, чтобы не создать клиента повторно.');
    return { found: [], all: null };
  }) : { found: [], all: true };
  if (all === false) problems.push('В Jobber слишком много клиентов с похожим именем, показаны не все. Проверьте там, нет ли нужного.');

  const { list, likely, chosen } = matchRequests(lead, requests ?? []);
  const requested = list.find((r) => r.id === (saved ? saved.requestId : chosen));
  const clients = found.filter((c) => c.id !== requested?.clientId);

  if (saved) {
    // Before it was kept what the chat said, Thumbtack's number was filled in when there was no other.
    const isRelay = !lead.booking?.said && normalizePhone(saved.phone) === normalizePhone(lead.phone) && !fixedFields(lead.booking, saved).includes('phone');
    const form = { ...saved, clientId: saved.clientId ?? '', lines: linesOf(saved), phone: isRelay ? '' : formatPhone(saved.phone) };
    // A visit that is in the calendar, or may be, would overlap with itself.
    const warning = lead.booking?.visitId || lead.booking?.pending === 'visit' ? '' : await checkTime(form);
    const length = ((nyMoment(form.end) ?? 0) - (nyMoment(form.start) ?? 0)) / 60_000;
    return {
      form, requests: list, clients, said: lead.booking?.said ?? null, ...offered, namesake: false, warning, problems,
      duration: length > 0 ? length : schedule.duration, estimated: false,
    };
  }

  const isFullName = /\S\s+\S/.test(name.trim());
  // A request that may be this lead's, or requests that didn't load, are for the owner to look at.
  const client = requests && !likely && all && isFullName && found.length === 1 ? found[0] : undefined;
  // Nobody found makes it a new client. When somebody is, or it isn't known, the owner says so.
  const isNew = requests?.length === 0 && all && !found.length;
  const choice: Choice = { requestId: chosen || (client || isNew ? '' : null), clientId: client?.id ?? '' };

  const said: Said = {
    ...fillPlace(tidyPlace(placeOf(got)), [tidyPlace(partsOf(lead.address))]),
    phone: isUsPhone(got.phone) ? formatPhone(normalizePhone(got.phone)) : '', chatRead,
  };
  const duration = got.minutes || schedule.duration;
  const contact = fillFrom(said, requested ?? client);
  const form: BookingForm = {
    name, start: got.start, title: got.title, notes: got.notes,
    // The line is a handyman's work.
    lines: rulesFor(lead) === 'computer' || !got.hours ? [] : [lineFrom(labor, String(got.hours))], ...contact, ...choice,
    end: endFrom(got.start, duration), message: confirmation({ ...contact, start: got.start }).en,
  };
  return {
    form, requests: list, clients, said, ...offered, namesake: chosen !== '' && clients.length > 0, warning: await checkTime(form), problems,
    duration, estimated: got.minutes > 0,
  };
}
