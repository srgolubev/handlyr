import 'server-only';
import { checkTime } from './bookingDraft';
import { firstNameOf, fixedFields, foreignPhones, isFixed, isLikely, isPast, isSameChoice, splitContact, type BookingForm, type Said } from './bookingForm';
import { normalizePhone } from './contacts';
import { reread } from './conversation';
import { JobberError, jobber } from './jobberApi';
import { confirmationProblem, isBookable, lastFromCustomer, mergeMessages, stopAuto, type Booking, type Lead } from './leads';
import { editLead, readLeads } from './leadStore';
import { namesOtherTime } from './offer';
import { placeFromJobber, placeLine, samePlace, sameText, type JobberAddress } from './place';
import { reportStatus } from './report';
import { forJobber, linesOf } from './services';
import { nyMoment } from './slots';
import { isAuthorized, sendMessage, ThumbtackError } from './thumbtackApi';

// Schedules a visit in Jobber, marks the lead booked and confirms the visit to the customer.
// Each step is written down before it starts and after it ends, so the next press goes on from
// there. After a step without an answer, that press first looks for what it may have created.

/** Only real leads: Thumbtack's sandbox never reaches Jobber. */
const ENV = 'production';
const TIMEZONE = 'America/New_York';
/** Our clock and Jobber's may differ. */
const SKEW = 2 * 60_000;
const MUTATION_TIMEOUT = 30_000;
/** How long after its start a step without an answer may still show up in Jobber. */
const SETTLE = 2 * 60_000;

const ASK_AGAIN = 'Jobber не ответил. Через пару минут нажмите «Продолжить», проверю, что уже создано.';
const FAILED = 'Jobber вернул ошибку. Через пару минут нажмите «Продолжить», проверю, что уже создано.';
const NOT_YET = 'Jobber ещё не показал запись. Подождите пару минут и нажмите «Продолжить» ещё раз.';
const SEVERAL = 'В Jobber несколько подходящих записей. Проверьте там, прежде чем продолжать.';
const GONE = 'Записи, с которой надо продолжить, уже нет в Jobber. Проверьте там.';
const NEWS = 'Клиент написал новое сообщение. Прочитайте его и откройте форму ещё раз.';
const NEWS_LATE = 'Визит записан, но клиент написал новое сообщение. Подтверждение не отправлено, ответьте в чате.';

export interface Booked {
  lead: Lead;
  /** What went wrong, for the owner. */
  problem?: string;
  /** What is wrong with the time. Nothing was created: the owner has to see it first. */
  warning?: string;
}

/** Ends the work. The message is for the owner. */
class Stop extends Error {}
class TimeWarning extends Error {}

// --- Jobber ---

interface Page<T> { nodes: T[]; pageInfo: { hasNextPage: boolean } }
interface Phone { number: string; normalizedPhoneNumber: string | null }
interface OwnPhone extends Phone { id: string }
interface Property { id: string; address: JobberAddress | null }
interface Client { id: string; phones: OwnPhone[]; clientProperties: Page<Property> }
interface Job { id: string; jobberWebUri: string }
interface ClientJob extends Job { createdAt: string; property: { id: string } | null; request: { id: string; createdAt: string } | null }
interface JobsOfClient { name: string | null; phones: Phone[]; jobs: Page<ClientJob> }
interface Visit { id: string; startAt: string | null; endAt: string | null }

const CLIENT = `fragment Booked on Client {
  id phones { id number normalizedPhoneNumber primary }
  clientProperties(first: 100) { nodes { id address { street1 street2 city province postalCode } } pageInfo { hasNextPage } }
}`;
const READ_USER = 'query BookingUser { user { id } }';
const READ_REQUEST = `query BookingRequest($id: EncodedId!) { request(id: $id) { client { ...Booked } } }
${CLIENT}`;
const READ_CLIENT = `query BookingClient($id: EncodedId!) { client(id: $id) { ...Booked } }
${CLIENT}`;
const readClientsSince = (at: number) => `query BookingClientsSince {
  clients(first: 100, filter: { createdAt: { after: "${new Date(at).toISOString()}" } }) {
    nodes { id name createdAt phones { number normalizedPhoneNumber } } pageInfo { hasNextPage }
  }
}`;
/** Any phone the search finds, of any client. It may bring more than asked for. */
const READ_PHONES = `query BookingPhones($phone: String!) {
  clientPhones(first: 100, searchTerm: $phone) { nodes { number normalizedPhoneNumber } pageInfo { hasNextPage } }
}`;
const READ_JOBS = `query BookingJobs($id: EncodedId!) {
  client(id: $id) {
    name phones { number normalizedPhoneNumber }
    jobs(first: 100) { nodes { id createdAt jobberWebUri property { id } request { id createdAt } } pageInfo { hasNextPage } }
  }
}`;
const READ_VISITS = `query BookingVisits($id: EncodedId!) {
  job(id: $id) { visits(first: 100) { nodes { id startAt endAt } pageInfo { hasNextPage } } }
}`;
const EDIT_CLIENT = `mutation BookingClientEdit($id: EncodedId!, $input: ClientEditInput!) {
  clientEdit(clientId: $id, input: $input) { client { id } userErrors { message path } }
}`;
const CREATE_CLIENT = `mutation BookingClientCreate($input: ClientCreateInput!) {
  clientCreate(input: $input) { client { id } userErrors { message path } }
}`;
const CREATE_PROPERTY = `mutation BookingPropertyCreate($clientId: EncodedId!, $input: PropertyCreateInput!) {
  propertyCreate(clientId: $clientId, input: $input) { properties { id } userErrors { message path } }
}`;
const CREATE_JOB = `mutation BookingJobCreate($input: JobCreateAttributes!) {
  jobCreate(input: $input) { job { id jobberWebUri } userErrors { message path } }
}`;
const CREATE_VISIT = `mutation BookingVisitCreate($jobId: EncodedId!, $input: VisitCreateInput!) {
  visitCreate(jobId: $jobId, input: $input) { createdVisits { id startAt endAt } userErrors { message path } }
}`;

/** Reads from Jobber. Without an answer the work ends: what isn't known may exist. */
async function look<T>(query: string, variables: object = {}): Promise<T> {
  try {
    return await jobber<T>(query, variables);
  } catch (e) {
    if (!(e instanceof JobberError)) throw e;
    throw new Stop(`${e.message}. Проверить записи в Jobber не удалось, ничего нового не создано.`);
  }
}

function nodesOf<T>(page: Page<T> | undefined): T[] {
  if (!page) throw new Stop(GONE);
  if (page.pageInfo.hasNextPage) throw new Stop('В Jobber слишком много записей, проверить их не удалось. Запишите визит прямо там.');
  return page.nodes;
}

/** The one that fits, if any. */
function only<T>(found: T[]): T | undefined {
  if (found.length > 1) throw new Stop(SEVERAL);
  return found[0];
}

const isPhone = (phone: string) => (p: Phone) => phone !== '' && normalizePhone(p.normalizedPhoneNumber || p.number) === phone;
const hasPhone = (phones: Phone[], phone: string) => phones.some(isPhone(phone));

/**
 * What makes the customer's own number the main one, in the place of Thumbtack's `relay`. Nothing when the card is fine.
 * Other numbers stay. `foreign` are Thumbtack's numbers for other leads: finding one in the card is no reason to delete.
 */
function phoneChange(phones: OwnPhone[], phone: string, relay: string, foreign: Set<string>) {
  if (!phone) return undefined;
  const own = phones.find(isPhone(phone));
  // The customer may have written the very number Thumbtack gives.
  const relays = phone === relay || (own && foreign.has(phone)) ? [] : phones.filter(isPhone(relay));
  if (own) return relays.length ? { phonesToEdit: [{ id: own.id, primary: true }], phonesToDelete: relays.map((p) => p.id) } : undefined;
  return relays.length ? { phonesToEdit: [{ id: relays[0].id, number: phone, primary: true }] } : { phonesToAdd: [{ number: phone, primary: true }] };
}

const isAt = ({ address }: Property, f: BookingForm) => address !== null && samePlace(placeFromJobber(address), f);

const jobIds = ({ id, jobberWebUri: url }: Job): Partial<Booking> =>
  ({ jobId: id, jobUrl: url?.startsWith('https://secure.getjobber.com/') ? url : undefined });

const iso = (at: string | null) => (at ? new Date(at).toISOString() : undefined);
const visitIds = (v: Visit): Partial<Booking> => ({ visitId: v.id, start: iso(v.startAt), end: iso(v.endAt) });
const isOnTime = (b: Partial<Booking>, f: BookingForm) =>
  Date.parse(b.start ?? '') === nyMoment(f.start) && Date.parse(b.end ?? '') === nyMoment(f.end);
const when = (at?: string) =>
  (at ? new Date(at).toLocaleString('ru-RU', { timeZone: TIMEZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'неизвестное время');
const jobberTime = (local: string) => ({ date: local.slice(0, 10), time: `${local.slice(11)}:00`, timezone: TIMEZONE });

// --- The button ---

// Shared through globalThis: routes may each load their own copy of this module.
const shared = globalThis as typeof globalThis & { __adminBookings?: Set<string> };
const busy = (shared.__adminBookings ??= new Set());

/**
 * Does what is left to do for this booking. `seen` is the warning about the time that the owner has read,
 * `read` the customer's last message when the form was opened, `said` what the chat said, kept for the next time.
 */
export async function book(id: string, form: BookingForm, seen = '', read = '', said?: Said): Promise<Booked> {
  const find = async () => (await readLeads(ENV)).leads.find((l) => l.id === id);
  const mine = !busy.has(id);
  if (mine) busy.add(id);
  let lead: Lead | undefined;
  try {
    lead = await find();
    if (!lead) throw new Error('No such lead');
    if (!mine) return { lead, problem: 'Запись уже идёт. Подождите минуту.' };
    return await run(lead.id, form, seen, read, said);
  } catch (e) {
    if (!lead || !(e instanceof Stop || e instanceof TimeWarning)) throw e;
    return { lead: (await find()) ?? lead, [e instanceof Stop ? 'problem' : 'warning']: e.message };
  } finally {
    if (mine) busy.delete(id);
  }
}

/** The lead as the work starts. Automatic replies end here: from now on the owner speaks. */
async function takeOver(id: string): Promise<Lead> {
  let refusal = '';
  const lead = await editLead(ENV, id, (l) => {
    if (l.booking?.visitId && !isBookable(l)) return l.booking.message === 'sending' ? { ...l, booking: { ...l.booking, message: 'unknown' } } : l;
    if (!isBookable(l)) refusal = 'Заявка уже не в работе, визит не записан.';
    else if (l.auto?.sending && !l.auto.stopped) refusal = 'ИИ сейчас отправляет ответ клиенту. Подождите минуту и нажмите ещё раз.';
    return refusal ? l : stopAuto(l, 'Вы записываете визит в Jobber.');
  });
  if (!lead || refusal) throw new Stop(refusal || 'Заявка удалена из админки.');
  return lead;
}

async function run(id: string, form: BookingForm, seen: string, read: string, said?: Said): Promise<Booked> {
  const lead = await takeOver(id);
  if (lead.booking?.visitId && !isBookable(lead)) return { lead, problem: confirmationProblem(lead) || undefined };

  const old = lead.booking;
  // A form saved before a field was added doesn't have it.
  if (fixedFields(old, form).some((key) => (key === 'lines' ? JSON.stringify(linesOf(old?.form)) !== JSON.stringify(form.lines) : (old?.form?.[key] ?? '') !== form[key]))) {
    throw new Stop('Часть данных уже отправлена в Jobber, а в форме они другие. Откройте форму ещё раз.');
  }
  const otherTime = namesOtherTime(splitContact(form.message).rest, form.start, form.end, firstNameOf(form.name));
  if (otherTime) throw new Stop(`В сообщении клиенту другое время: «${otherTime}».`);
  /** What is known to exist. Records made for another request or client are of no use. */
  let known: Booking = { at: old?.at ?? new Date().toISOString() };
  const isSameClient = isSameChoice(old?.form, form);
  if (old && isSameClient) known = { ...old, pending: undefined, pendingAt: undefined };
  const heard = said ?? old?.said;
  const isRecent = (at: string) => Date.parse(at) >= Date.parse(known.at) - SKEW;

  async function write(change: Partial<Booking>, starting = false): Promise<Lead> {
    const next = await editLead(ENV, id, (l) => (starting && !isBookable(l) ? l : { ...l, booking: { ...known, form, ...(heard && { said: heard }), ...change } }));
    if (!next) throw new Stop('Заявка удалена из админки. Проверьте в Jobber, что уже создано.');
    if (starting && !isBookable(next)) throw new Stop('Заявка уже не в работе, запись остановлена.');
    return next;
  }

  /** Before a step is repeated: Jobber may still be working on the first try. */
  function letSettle(step: Booking['pending']) {
    if (old?.pending === step && Date.now() - Date.parse(old?.pendingAt ?? known.at) < SETTLE) throw new Stop(NOT_YET);
  }

  let checked = false;
  /** One change in Jobber. `pick` finds the new ids in the answer. */
  async function step<T>(pending: Booking['pending'], query: string, variables: object, pick: (data: T) => Partial<Booking> | undefined) {
    if (!checked) {
      const warning = await checkTime(form);
      if (warning && warning !== seen) throw new TimeWarning(warning);
      const latest = await reread(ENV, id).catch((e) => {
        if (!(e instanceof ThumbtackError)) throw e;
        throw new Stop(`Не удалось перечитать чат, ничего нового не создано. ${e.message}.`);
      });
      if (latest && lastFromCustomer(latest) !== read) throw new Stop(NEWS);
      checked = true;
    }
    await write({ pending, pendingAt: new Date().toISOString() }, true);
    let data: T;
    try {
      data = await jobber<T>(query, variables, MUTATION_TIMEOUT);
    } catch (e) {
      if (!(e instanceof JobberError)) throw e;
      // Any other answer than a server's own failure is an error next to data.
      if (e.unknown) throw new Stop(e.status > 0 && e.status < 500 ? FAILED : ASK_AGAIN);
      await write({});
      throw new Stop(`${e.message}.`);
    }
    const ids = pick(data);
    if (!ids) throw new Stop(ASK_AGAIN);
    known = { ...known, ...ids };
    await write({});
  }

  // The visit was made and the site stopped before the rest.
  if (known.visitId) {
    await write({}, true);
    return confirm(id, form, known, read);
  }

  /** `isTaken`: a job that isn't ours is from this lead's request. The owner may have made it by hand. */
  async function jobsOfClient() {
    const { client } = await look<{ client: JobsOfClient | null }>(READ_JOBS, { id: known.clientId });
    const jobs = nodesOf(client?.jobs);
    const phones = client!.phones.map((p) => p.normalizedPhoneNumber || p.number);
    const isOurs = ({ request: r }: ClientJob) => r !== null
      && (form.requestId ? r.id === form.requestId : form.clientId !== '' && isLikely(lead, { name: client!.name ?? '', phones, createdAt: r.createdAt }));
    return { jobs, isTaken: jobs.some(isOurs) };
  }
  function refuseSecond({ isTaken }: { isTaken: boolean }) {
    if (isTaken) throw new Stop('По этой заявке в Jobber уже есть работа. Проверьте её там.');
  }

  const { user } = await look<{ user: { id: string } }>(READ_USER);

  // A job made of these may exist already, so they stay as they were.
  if (!isFixed(old)) {
    let client: Client | null | undefined;
    if (form.requestId) {
      client = (await look<{ request: { client: Client | null } | null }>(READ_REQUEST, { id: form.requestId })).request?.client;
      if (!client) throw new Stop('Этой заявки уже нет в Jobber. Выберите другую.');
    } else {
      const clientId = form.clientId || known.clientId || (isSameClient && old?.pending === 'client' ? await findClient(form, isRecent, known.at) : undefined);
      if (clientId) {
        ({ client } = await look<{ client: Client | null }>(READ_CLIENT, { id: clientId }));
        if (!client) throw new Stop(form.clientId ? 'Этого клиента уже нет в Jobber. Выберите другого.' : GONE);
      }
    }
    if (client && client.id !== known.clientId) known = { at: known.at, clientId: client.id };
    if (form.requestId || form.clientId) refuseSecond(await jobsOfClient());

    // A client made here got the phone at once. If it's gone, the owner changed it in Jobber.
    const phones = client && (form.requestId || form.clientId)
      ? phoneChange(client.phones, form.phone, normalizePhone(lead.phone), foreignPhones(lead, (await readLeads(ENV)).leads)) : undefined;
    if (!client) {
      if (isSameClient) letSettle('client');
      if (form.phone) {
        const { clientPhones } = await look<{ clientPhones: Page<Phone> }>(READ_PHONES, { phone: form.phone });
        if (hasPhone(nodesOf(clientPhones), form.phone)) throw new Stop('В Jobber уже есть клиент с этим телефоном. Выберите его заявку или запишите визит в Jobber.');
      }
      const [firstName, ...rest] = form.name.split(/\s+/);
      const own = form.phone ? [{ number: form.phone, primary: true }] : undefined;
      await step<{ clientCreate?: { client?: { id: string } | null } }>('client', CREATE_CLIENT, { input: { firstName, lastName: rest.join(' ') || undefined, phones: own } },
        (data) => (data.clientCreate?.client ? { clientId: data.clientCreate.client.id } : undefined));
    } else if (phones) {
      if (isSameClient) {
        letSettle('client');
        letSettle('property'); // this step would take its place in what is written down
      }
      await step('client', EDIT_CLIENT, { id: client.id, input: phones }, () => ({}));
    }

    const address = placeLine(form);
    if (known.address !== address) known = { ...known, address, propertyId: undefined };
    if (!known.propertyId && client) {
      const same = nodesOf(client.clientProperties).filter((p) => isAt(p, form));
      // Two that were there before are as good as each other. Two after a lost answer are a question.
      if (old?.pending === 'property') only(same);
      known.propertyId = same[0]?.id;
    }
    if (!known.propertyId) {
      if (old?.address === address && old.clientId === known.clientId) letSettle('property');
      const place = { street1: form.street, street2: form.apt || undefined, city: form.city, province: form.state, postalCode: form.zip, country: 'US' };
      await step<{ propertyCreate?: { properties?: { id: string }[] } }>('property', CREATE_PROPERTY, { clientId: known.clientId, input: { properties: [{ address: place }] } },
        (data) => { const made = data.propertyCreate?.properties; return made?.length === 1 ? { propertyId: made[0].id } : undefined; });
    }
  }

  const texts = { title: form.title || undefined, instructions: form.notes || undefined };
  if (old?.pending === 'job') {
    const found = await jobsOfClient();
    const taken = new Set((await readLeads(ENV)).leads.filter((l) => l.id !== id).map((l) => l.booking?.jobId));
    const job = only(found.jobs.filter((j) => isRecent(j.createdAt) && j.property?.id === known.propertyId && !taken.has(j.id)));
    if (job) known = { ...known, ...jobIds(job) };
    else refuseSecond(found);
  }
  // The owner may have added a visit by hand after a refusal.
  const mayHaveVisit = Boolean(known.jobId);
  if (!known.jobId) {
    letSettle('job');
    await step<{ jobCreate?: { job?: Job | null } }>('job', CREATE_JOB, {
      input: {
        propertyId: known.propertyId, requestId: form.requestId || undefined, ...texts,
        lineItems: form.lines.length ? forJobber(form.lines) : undefined,
        invoicing: { invoicingType: 'FIXED_PRICE', invoicingSchedule: 'ON_COMPLETION' }, scheduling: { createVisits: false, notifyTeam: false },
      },
    }, (data) => (data.jobCreate?.job ? jobIds(data.jobCreate.job) : undefined));
  }

  if (mayHaveVisit) {
    const { job } = await look<{ job: { visits: Page<Visit> } | null }>(READ_VISITS, { id: known.jobId });
    const visit = only(nodesOf(job?.visits));
    if (visit) {
      const ids = visitIds(visit);
      if (!isOnTime(ids, form)) {
        throw new Stop(`Визит уже создан в Jobber на ${when(ids.start)}. Укажите в форме то же начало и конец или сначала перенесите визит в Jobber.`);
      }
      known = { ...known, ...ids };
      await write({});
    }
  }
  if (!known.visitId) {
    letSettle('visit');
    if (isPast(form.start.slice(0, 10))) throw new Stop('Эта дата уже прошла, а визита в Jobber нет. Укажите новую дату.');
    const schedule = { startAt: jobberTime(form.start), endAt: jobberTime(form.end), notifyTeam: false, teamMemberIdsToAssign: [user.id] };
    await step<{ visitCreate?: { createdVisits?: Visit[] } }>('visit', CREATE_VISIT, { jobId: known.jobId, input: { visits: [{ ...texts, schedule }] } },
      (data) => (data.visitCreate?.createdVisits?.[0] ? visitIds(data.visitCreate.createdVisits[0]) : undefined));
  }
  return confirm(id, form, known, read);
}

/** The client that a try without an answer may have created. Without a phone in the form ours has none either, unlike a namesake. */
async function findClient(form: BookingForm, isRecent: (at: string) => boolean, at: string): Promise<string | undefined> {
  type Found = { id: string; name: string | null; createdAt: string; phones: Phone[] };
  const { clients } = await look<{ clients: Page<Found> }>(readClientsSince(Date.parse(at) - SKEW));
  return only(nodesOf(clients).filter((c) => isRecent(c.createdAt)
    && (form.phone ? hasPhone(c.phones, form.phone) : !c.phones.length && sameText(c.name ?? '') === sameText(form.name))))?.id;
}

/** After the visit exists: the status, then the message. A failure here changes nothing in Jobber. */
async function confirm(id: string, form: BookingForm, booking: Booking, read: string): Promise<Booked> {
  const reporting = await isAuthorized(ENV);
  // Unlike other changes of the status, this one doesn't mean that the last message is dealt with.
  const latest = await editLead(ENV, id, (l) => (l.status !== 'open' && l.status !== 'booked' ? l
    : { ...l, status: 'booked', statusAt: new Date().toISOString(), lostBy: undefined, unsent: reporting }));
  if (!latest) throw new Stop('Визит создан в Jobber, но заявка уже удалена из админки. Клиенту ничего не отправлено.');
  if (latest.status !== 'booked') {
    return { lead: latest, problem: 'Заявку закрыли, пока создавался визит. Он остался в Jobber, клиенту ничего не отправлено.' };
  }

  const problems: string[] = [];
  let lead = latest;
  if (reporting) {
    const told = await reportStatus(ENV, id);
    lead = told.lead;
    if (told.problem) problems.push(`Статус не дошёл до Thumbtack. ${told.problem}.`);
  }
  const done = (): Booked => ({ lead, problem: problems.join(' ') || undefined });

  const isLate = nyMoment(form.start)! <= Date.now();
  if (!isOnTime(booking, form)) problems.push(`Jobber записал визит на другое время: ${when(booking.start)}. Проверьте его там. Подтверждение не отправлено.`);
  else if (form.message && isLate) problems.push('Время визита уже прошло, подтверждение не отправлено.');
  const isWanted = form.message !== '' && isOnTime(booking, form) && !isLate;

  try {
    lead = (await reread(ENV, id)) ?? lead;
  } catch (e) {
    if (!(e instanceof ThumbtackError)) throw e;
    problems.push(`Визит записан, но не удалось перечитать чат. ${e.message}. Подтверждение не отправлено, проверьте чат и напишите клиенту.`);
    return done();
  }

  const mark = (message: Booking['message']) => (l: Lead): Lead => ({ ...l, booking: { ...l.booking!, message } });
  // Written down first: after a crash it must not go out a second time.
  let next = '' as '' | 'send' | 'news' | 'done';
  lead = (await editLead(ENV, id, (l) => {
    next = '';
    if (l.status !== 'booked' || !l.booking || l.booking.message) return l;
    // The lead stays among the ones to answer.
    if (lastFromCustomer(l) !== read) { next = 'news'; return l; }
    const answered = { ...l, answeredAt: new Date().toISOString() };
    next = 'done';
    if (!isWanted) return answered;
    // After a crash the owner may have sent it by hand.
    if (l.messages.some((m) => m.from === 'business' && m.text === form.message)) return mark('sent')(answered);
    next = 'send';
    return mark('sending')(answered);
  })) ?? lead;
  if (next === 'done') return done();
  if (next !== 'send') {
    problems.push(next === 'news' ? NEWS_LATE : 'Заявку изменили, пока создавался визит. Подтверждение не отправлено.');
    return done();
  }
  try {
    const sent = await sendMessage(ENV, id, form.message);
    lead = (await editLead(ENV, id, (l) => mark('sent')({ ...l, messages: mergeMessages(l.messages, sent ? [sent] : []) }))) ?? lead;
  } catch (e) {
    if (!(e instanceof ThumbtackError)) throw e;
    lead = (await editLead(ENV, id, mark(e.unknown ? 'unknown' : undefined))) ?? lead;
    problems.push(e.unknown ? confirmationProblem(lead) : `Подтверждение не отправлено. ${e.message}. Напишите клиенту в чате.`);
  }
  return done();
}
