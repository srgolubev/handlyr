import 'server-only';
import { checkTime, plainStreet } from './bookingDraft';
import { FIXED, isFixed, sameText, type BookingForm } from './bookingForm';
import { normalizePhone } from './contacts';
import { JobberError, jobber } from './jobberApi';
import { confirmationProblem, isBookable, mergeMessages, stopAuto, type Booking, type Lead } from './leads';
import { editLead, readLeads, updateLead } from './leadStore';
import { reportStatus } from './report';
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

const ASK_AGAIN = 'Jobber не ответил. Нажмите «Продолжить», проверю, что уже создано.';
const SEVERAL = 'В Jobber несколько подходящих записей. Проверьте там, прежде чем продолжать.';
const GONE = 'Записи, с которой надо продолжить, уже нет в Jobber. Проверьте там.';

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
interface Property { id: string; address: { street1: string | null; street2: string | null; postalCode: string | null } | null }
interface Client { id: string; phones: Phone[]; clientProperties: Page<Property> }
interface Job { id: string; jobberWebUri: string }
interface Visit { id: string; startAt: string | null; endAt: string | null }

const CLIENT = `fragment Booked on Client {
  id phones { number normalizedPhoneNumber }
  clientProperties(first: 100) { nodes { id address { street1 street2 postalCode } } pageInfo { hasNextPage } }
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
const READ_JOBS = `query BookingJobs($id: EncodedId!) {
  client(id: $id) { jobs(first: 100) { nodes { id createdAt jobberWebUri property { id } } pageInfo { hasNextPage } } }
}`;
const READ_VISITS = `query BookingVisits($id: EncodedId!) {
  job(id: $id) { visits(first: 100) { nodes { id startAt endAt } pageInfo { hasNextPage } } }
}`;
const EDIT_CLIENT = `mutation BookingClientEdit($id: EncodedId!, $input: ClientEditInput!) {
  clientEdit(clientId: $id, input: $input) { client { id } userErrors { message } }
}`;
const CREATE_CLIENT = `mutation BookingClientCreate($input: ClientCreateInput!) {
  clientCreate(input: $input) { client { id } userErrors { message } }
}`;
const CREATE_PROPERTY = `mutation BookingPropertyCreate($clientId: EncodedId!, $input: PropertyCreateInput!) {
  propertyCreate(clientId: $clientId, input: $input) { properties { id } userErrors { message } }
}`;
const CREATE_JOB = `mutation BookingJobCreate($input: JobCreateAttributes!) {
  jobCreate(input: $input) { job { id jobberWebUri } userErrors { message } }
}`;
const CREATE_VISIT = `mutation BookingVisitCreate($jobId: EncodedId!, $input: VisitCreateInput!) {
  visitCreate(jobId: $jobId, input: $input) { createdVisits { id startAt endAt } userErrors { message } }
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

const hasPhone = (phones: Phone[], phone: string) => phones.some((p) => normalizePhone(p.normalizedPhoneNumber || p.number) === phone);

/** "Apt. 2", "#2" and "2" are the same. */
const plainUnit = (unit: string) => unit.toLowerCase().replace(/^\s*(#|(apt|apartment|unit|suite|ste)\b\.?)\s*#?/, '').trim();
const isAt = ({ address: a }: Property, f: BookingForm) => a !== null
  && plainStreet(a.street1 ?? '') === plainStreet(f.street) && plainUnit(a.street2 ?? '') === plainUnit(f.apt)
  && (a.postalCode ?? '').trim().slice(0, 5) === f.zip.slice(0, 5);
const addressLine = (f: BookingForm) => [f.street, f.apt, f.city, f.state, f.zip].filter(Boolean).join(', ');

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

/** Does what is left to do for this booking. `seen` is the warning about the time that the owner has read. */
export async function book(id: string, form: BookingForm, seen = ''): Promise<Booked> {
  const find = async () => (await readLeads(ENV)).leads.find((l) => l.id === id);
  const mine = !busy.has(id);
  if (mine) busy.add(id);
  let lead: Lead | undefined;
  try {
    lead = await find();
    if (!lead) throw new Error('No such lead');
    if (!mine) return { lead, problem: 'Запись уже идёт. Подождите минуту.' };
    return await run(lead.id, form, seen);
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
    if (l.booking?.visitId) return l.booking.message === 'sending' ? { ...l, booking: { ...l.booking, message: 'unknown' } } : l;
    if (!isBookable(l)) refusal = 'Заявка уже не в работе, визит не записан.';
    else if (l.auto?.sending && !l.auto.stopped) refusal = 'ИИ сейчас отправляет ответ клиенту. Подождите минуту и нажмите ещё раз.';
    return refusal ? l : stopAuto(l, 'Вы записываете визит в Jobber.');
  });
  if (!lead || refusal) throw new Stop(refusal || 'Заявка удалена из админки.');
  return lead;
}

async function run(id: string, form: BookingForm, seen: string): Promise<Booked> {
  const lead = await takeOver(id);
  if (lead.booking?.visitId) return { lead, problem: confirmationProblem(lead) || undefined };

  const old = lead.booking;
  const fixed = isFixed(old);
  if (fixed && FIXED.some((key) => old?.form?.[key] !== form[key])) {
    throw new Stop('Эта работа уже отправлена в Jobber с другими данными. Откройте форму ещё раз.');
  }
  /** What is known to exist. Records made for another request are of no use. */
  let known: Booking = { at: old?.at ?? new Date().toISOString() };
  if (old && (fixed || old.form?.requestId === form.requestId)) known = { ...old, pending: undefined };
  const isRecent = (at: string) => Date.parse(at) >= Date.parse(known.at) - SKEW;

  async function write(change: Partial<Booking>, starting = false): Promise<Lead> {
    const next = await editLead(ENV, id, (l) => (starting && !isBookable(l) ? l : { ...l, booking: { ...known, form, ...change } }));
    if (!next) throw new Stop('Заявка удалена из админки. Проверьте в Jobber, что уже создано.');
    if (starting && !isBookable(next)) throw new Stop('Заявка уже не в работе, запись остановлена.');
    return next;
  }

  let checked = false;
  /** One change in Jobber. `pick` finds the new ids in the answer. */
  async function step<T>(pending: Booking['pending'], query: string, variables: object, pick: (data: T) => Partial<Booking> | undefined) {
    if (!checked) {
      const warning = await checkTime(form);
      if (warning && warning !== seen) throw new TimeWarning(warning);
      checked = true;
    }
    await write({ pending }, true);
    let data: T;
    try {
      data = await jobber<T>(query, variables);
    } catch (e) {
      if (!(e instanceof JobberError)) throw e;
      if (e.unknown) throw new Stop(ASK_AGAIN);
      await write({});
      throw new Stop(`${e.message}.`);
    }
    const ids = pick(data);
    if (!ids) throw new Stop(ASK_AGAIN);
    known = { ...known, ...ids };
    await write({});
  }

  const { user } = await look<{ user: { id: string } }>(READ_USER);

  // A job made of these may exist already, so they stay as they were.
  if (!fixed) {
    let client: Client | null | undefined;
    if (form.requestId) {
      client = (await look<{ request: { client: Client | null } | null }>(READ_REQUEST, { id: form.requestId })).request?.client;
      if (!client) throw new Stop('Этой заявки уже нет в Jobber. Выберите другую.');
    } else {
      const clientId = known.clientId ?? (old && await findClient([old.form ?? form, form], isRecent, known.at));
      if (clientId) {
        ({ client } = await look<{ client: Client | null }>(READ_CLIENT, { id: clientId }));
        if (!client) throw new Stop(GONE);
      }
    }
    if (client && client.id !== known.clientId) known = { at: known.at, clientId: client.id };

    if (!client) {
      const [firstName, ...rest] = form.name.split(/\s+/);
      const phones = form.phone ? [{ number: form.phone, primary: true }] : undefined;
      await step<{ clientCreate?: { client?: { id: string } | null } }>('client', CREATE_CLIENT, { input: { firstName, lastName: rest.join(' ') || undefined, phones } },
        (data) => (data.clientCreate?.client ? { clientId: data.clientCreate.client.id } : undefined));
    } else if (form.phone && !hasPhone(client.phones, form.phone)) {
      await step('client', EDIT_CLIENT, { id: client.id, input: { phonesToAdd: [{ number: form.phone, primary: false }] } }, () => ({}));
    }

    const address = addressLine(form);
    if (known.address !== address) known = { ...known, address, propertyId: undefined };
    if (!known.propertyId && client) {
      const same = nodesOf(client.clientProperties).filter((p) => isAt(p, form));
      // Two that were there before are as good as each other. Two after a lost answer are a question.
      if (old?.pending === 'property') only(same);
      known.propertyId = same[0]?.id;
    }
    if (!known.propertyId) {
      const place = { street1: form.street, street2: form.apt || undefined, city: form.city, province: form.state, postalCode: form.zip, country: 'US' };
      await step<{ propertyCreate?: { properties?: { id: string }[] } }>('property', CREATE_PROPERTY, { clientId: known.clientId, input: { properties: [{ address: place }] } },
        (data) => { const made = data.propertyCreate?.properties; return made?.length === 1 ? { propertyId: made[0].id } : undefined; });
    }
  }

  const texts = { title: form.title || undefined, instructions: form.notes || undefined };
  if (old?.pending === 'job') {
    type Found = Job & { createdAt: string; property: { id: string } | null };
    const { client } = await look<{ client: { jobs: Page<Found> } | null }>(READ_JOBS, { id: known.clientId });
    const taken = new Set((await readLeads(ENV)).leads.filter((l) => l.id !== id).map((l) => l.booking?.jobId));
    const job = only(nodesOf(client?.jobs).filter((j) => isRecent(j.createdAt) && j.property?.id === known.propertyId && !taken.has(j.id)));
    if (job) known = { ...known, ...jobIds(job) };
  }
  if (!known.jobId) {
    await step<{ jobCreate?: { job?: Job | null } }>('job', CREATE_JOB, {
      input: {
        propertyId: known.propertyId, requestId: form.requestId || undefined, ...texts,
        invoicing: { invoicingType: 'FIXED_PRICE', invoicingSchedule: 'ON_COMPLETION' }, scheduling: { createVisits: false, notifyTeam: false },
      },
    }, (data) => (data.jobCreate?.job ? jobIds(data.jobCreate.job) : undefined));
  }

  if (old?.pending === 'visit') {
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
    const schedule = { startAt: jobberTime(form.start), endAt: jobberTime(form.end), notifyTeam: false, teamMemberIdsToAssign: [user.id] };
    await step<{ visitCreate?: { createdVisits?: Visit[] } }>('visit', CREATE_VISIT, { jobId: known.jobId, input: { visits: [{ ...texts, schedule }] } },
      (data) => (data.visitCreate?.createdVisits?.[0] ? visitIds(data.visitCreate.createdVisits[0]) : undefined));
  }
  return confirm(id, form, known);
}

/** A client this booking may have created: with the phone we gave, or the name when there was none. */
async function findClient(forms: BookingForm[], isRecent: (at: string) => boolean, at: string): Promise<string | undefined> {
  type Found = { id: string; name: string | null; createdAt: string; phones: Phone[] };
  const { clients } = await look<{ clients: Page<Found> }>(readClientsSince(Date.parse(at) - SKEW));
  return only(nodesOf(clients).filter((c) => isRecent(c.createdAt)
    && forms.some((f) => (f.phone ? hasPhone(c.phones, f.phone) : sameText(c.name ?? '') === sameText(f.name)))))?.id;
}

/** After the visit exists: the status, then the message. A failure here changes nothing in Jobber. */
async function confirm(id: string, form: BookingForm, booking: Booking): Promise<Booked> {
  const latest = (await readLeads(ENV)).leads.find((l) => l.id === id);
  if (!latest) throw new Stop('Визит создан в Jobber, но заявка уже удалена из админки. Клиенту ничего не отправлено.');
  if (latest.status !== 'open' && latest.status !== 'booked') {
    return { lead: latest, problem: 'Заявку закрыли, пока создавался визит. Он остался в Jobber, клиенту ничего не отправлено.' };
  }

  const problems: string[] = [];
  const reporting = await isAuthorized(ENV);
  let lead = (await updateLead(ENV, id, { status: 'booked', unsent: reporting })) ?? latest;
  if (reporting) {
    const told = await reportStatus(ENV, id);
    lead = told.lead;
    if (told.problem) problems.push(`Статус не дошёл до Thumbtack. ${told.problem}.`);
  }
  const done = (): Booked => ({ lead, problem: problems.join(' ') || undefined });

  if (!isOnTime(booking, form)) {
    problems.push(`Jobber записал визит на другое время: ${when(booking.start)}. Проверьте его там. Подтверждение не отправлено.`);
    return done();
  }
  if (!form.message) return done();

  const mark = (message: Booking['message']) => (l: Lead): Lead => ({ ...l, booking: { ...l.booking!, message } });
  // Written down first: after a crash it must not go out a second time.
  let mine = false;
  lead = (await editLead(ENV, id, (l) => {
    if (l.status !== 'booked' || !l.booking || l.booking.message) return l;
    mine = true;
    return mark('sending')(l);
  })) ?? lead;
  if (!mine) {
    problems.push('Заявку изменили, пока создавался визит. Подтверждение не отправлено.');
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
