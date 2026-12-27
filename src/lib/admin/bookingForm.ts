// The form for scheduling a lead in Jobber. Shared by the chat and the API.
import { formatPhone, normalizePhone } from './contacts';
import type { Booking, Lead } from './leads';
import { fillPlace, placeLine, samePlace, sameText, type Place } from './place';
import { nyDate, nyLocal, nyMoment } from './slots';

export interface BookingForm extends Place {
  name: string;
  phone: string;
  /** New York time, 2026-12-29T10:00. */
  start: string;
  end: string;
  title: string;
  /** How many hours of labor to charge, empty for no line in the job. Missing in forms saved before it was added. */
  hours: string;
  notes: string;
  /** Empty means a new client, null that nothing is chosen yet. */
  requestId: string | null;
  /** A client chosen in Jobber without a request, empty otherwise. Missing in forms saved before it was added. */
  clientId: string;
  message: string;
}

/** The longest text of each field. */
export const LIMITS: Record<keyof BookingForm, number> = {
  name: 200, phone: 40, street: 300, apt: 300, city: 300, state: 40, zip: 10, start: 16, end: 16,
  title: 200, hours: 5, notes: 5000, requestId: 200, clientId: 200, message: 16_000,
};
const FIELDS = Object.keys(LIMITS) as (keyof BookingForm)[];

/** What a job is made of. */
export const FIXED = ['name', 'phone', 'street', 'apt', 'city', 'state', 'zip', 'title', 'hours', 'requestId', 'clientId'] as const;
/** Whether the job exists, or may exist. Then only the time, notes and message can still change. */
export const isFixed = (b?: Booking) => Boolean(b && (b.jobId || b.pending === 'job'));

/** Who the visit is for. */
export type Choice = Pick<BookingForm, 'requestId' | 'clientId'>;
export const isSameChoice = (a: Choice | undefined, b: Choice) =>
  a !== undefined && a.requestId === b.requestId && (a.clientId ?? '') === (b.clientId ?? '');
const NEW_CLIENT: Choice = { requestId: '', clientId: '' };

/** The fields that can't change any more, when the form is for this client: what they made exists, or may exist. */
export function fixedFields(b: Booking | undefined, choice: Choice): readonly (keyof BookingForm)[] {
  if (b?.visitId) return [...FIXED, 'start', 'end', 'notes'];
  if (isFixed(b)) return FIXED;
  const isOurClient = isSameChoice(b?.form, NEW_CLIENT) && (b?.clientId || b?.pending === 'client');
  return isOurClient && isSameChoice(choice, NEW_CLIENT) ? ['name', 'phone'] : [];
}

/** Whether this is the time of a visit that exists, or may exist. Its day may have passed. */
export const mayHavePassed = (start: string, b?: Booking) => Boolean(b && (b.visitId || b.pending === 'visit') && b.form?.start === start);

/** The line of a job, as it stands in Jobber's list of services. */
export const LABOR = {
  name: 'General Handyman Labor', unitPrice: 69, taxable: true,
  description: 'Hourly labor charge for general handyman services including minor repairs, installations, and maintenance tasks.',
};
const MOST_HOURS = 24;
/** Hours as a number, 0 when there are none, null when that isn't an amount of work. */
export function hoursOf(text: string): number | null {
  const plain = text.trim().replace(',', '.');
  if (!plain) return 0;
  const hours = /^\d*\.?\d+$/.test(plain) ? Number(plain) : 0;
  return hours > 0 && hours <= MOST_HOURS ? hours : null;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A visit that ends on the next day is taken for a mistake when it's longer. */
const LONGEST_NIGHT = DAY / 2;

export const isUsPhone = (phone: string) => /^[2-9]\d{9}$/.test(normalizePhone(phone));

/** Whether a New York date, 2026-12-29, is before today. */
export const isPast = (date: string) => date !== '' && date < nyDate(Date.now());

/** What is wrong with each field, for the owner. `saved` is an unfinished booking. */
export function bookingErrors(f: BookingForm, saved?: Booking): Partial<Record<keyof BookingForm, string>> {
  const errors: Partial<Record<keyof BookingForm, string>> = {};
  if (!f.name.trim()) errors.name = 'Укажите имя клиента';
  if (f.phone.trim() && !isUsPhone(f.phone)) errors.phone = 'Нужен номер США из 10 цифр';
  if (!f.street.trim()) errors.street = 'Укажите улицу и дом';
  if (!f.city.trim()) errors.city = 'Укажите город';
  if (!/^[a-z]{2}$/i.test(f.state.trim())) errors.state = 'Укажите штат двумя буквами, например NY';
  if (!/^\d{5}(-\d{4})?$/.test(f.zip.trim())) errors.zip = 'Укажите почтовый индекс, 5 цифр';
  const [start, end] = [nyMoment(f.start), nyMoment(f.end)];
  if (start === null) errors.start = 'Укажите дату и время начала';
  else if (isPast(f.start.slice(0, 10)) && !mayHavePassed(f.start, saved)) errors.start = 'Эта дата уже прошла.';
  if (end === null) errors.end = 'Укажите время конца';
  else if (start !== null && end <= start) errors.end = 'Проверьте время: конец должен быть позже начала';
  else if (start !== null && end - start > DAY) errors.end = 'Проверьте время: визит длиннее суток';
  if (hoursOf(f.hours) === null) errors.hours = `Укажите число часов, не больше ${MOST_HOURS}`;
  if (f.requestId === null) errors.requestId = 'Выберите заявку или нового клиента.';
  return errors;
}

/** Reads a form that may be unfinished. Null when it isn't one, or a text is too long. */
export function readForm(v: unknown): BookingForm | null {
  if (typeof v !== 'object' || v === null) return null;
  const raw = v as Record<string, unknown>;
  const form: Record<string, string | null> = {};
  for (const key of FIELDS) {
    const value = raw[key];
    if (key === 'requestId' && value === null) {
      form[key] = null;
      continue;
    }
    if ((key === 'clientId' || key === 'hours') && value === undefined) {
      form[key] = '';
      continue;
    }
    if (typeof value !== 'string' || value.length > LIMITS[key]) return null;
    form[key] = value.trim();
  }
  // A request brings its own client.
  if (form.requestId !== '') form.clientId = '';
  return form as unknown as BookingForm;
}

/** Reads a finished form. A string says what's wrong. */
export function parseBooking(v: unknown, saved?: Booking): BookingForm | string {
  const form = readForm(v);
  if (!form) return 'Неверные данные';
  const [problem] = Object.values(bookingErrors(form, saved));
  return problem ?? { ...form, phone: normalizePhone(form.phone), state: form.state.toUpperCase() };
}

/** What the form needs of a client's card in Jobber. */
export interface Card {
  name: string;
  phones: string[];
  /** The ones that may be the customer's own, ten digits: not from Thumbtack. */
  own: string[];
  places: Place[];
  /** It has more addresses than were read. */
  more: boolean;
}

export interface JobberClient extends Card { id: string }

export interface JobberRequest extends Card {
  id: string;
  clientId: string;
  title: string;
  createdAt: string;
}

/** Thumbtack gave no name. */
const NAMELESS = 'Без имени';
export const nameOf = (lead: Lead) => (lead.name === NAMELESS ? '' : lead.name);

const NEAR = 60 * MINUTE;

/** How far from the lead its request in Jobber may have been created. */
export const AROUND = 7 * DAY;

/** Whether this may be the lead's own request: Thumbtack's number, or the name within the hour. */
export function isLikely(lead: Lead, r: Pick<JobberRequest, 'name' | 'phones' | 'createdAt'>): boolean {
  const [phone, name] = [normalizePhone(lead.phone), sameText(nameOf(lead))];
  const away = Math.abs(Date.parse(r.createdAt) - Date.parse(lead.createdAt));
  return (phone !== '' && away <= AROUND && r.phones.some((p) => normalizePhone(p) === phone)) || (name !== '' && away <= NEAR && sameText(r.name) === name);
}

/** The requests with the likely ones first, how many those are, and the one that is clearly this lead's: the only likely one. */
export function matchRequests(lead: Lead, all: JobberRequest[]): { list: JobberRequest[]; likely: number; chosen: string } {
  const newest = [...all].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const likely = newest.filter((r) => isLikely(lead, r));
  return { list: [...likely, ...newest.filter((r) => !likely.includes(r))], likely: likely.length, chosen: likely.length === 1 ? likely[0].id : '' };
}

/** The numbers Thumbtack gave for other leads: in a client's card they aren't the customer's own. */
export const foreignPhones = (lead: Lead, leads: Lead[]): Set<string> =>
  new Set(leads.map((l) => normalizePhone(l.phone)).filter((p) => p && p !== normalizePhone(lead.phone)));

export type Contact = Place & Pick<BookingForm, 'phone'>;
const NO_CONTACT: Contact = { street: '', apt: '', city: '', state: '', zip: '', phone: '' };
const CONTACT = Object.keys(NO_CONTACT) as (keyof Contact)[];
const contactOf = (c: Contact) => Object.fromEntries(CONTACT.map((key) => [key, c[key]])) as unknown as Contact;

/** What is known from the chat and the lead, before looking at any card. */
export interface Said extends Contact {
  /** Whether the AI has read the chat. Without it a missing phone means nothing. */
  chatRead: boolean;
}

/** Reads what the page sends back with the form. */
export function readSaid(v: unknown): Said | undefined {
  const raw = (v ?? {}) as Record<string, unknown>;
  if (CONTACT.some((key) => typeof raw[key] !== 'string' || (raw[key] as string).length > LIMITS[key])) return undefined;
  return { ...contactOf(raw as unknown as Contact), chatRead: raw.chatRead === true };
}

/** The address and phone for this client. What the customer said goes first. */
export function fillFrom(said: Contact, card: Card | undefined): Contact {
  const { phone, ...place } = contactOf(said);
  const own = new Set(card?.own);
  return { ...fillPlace(place, card?.places ?? []), phone: phone || (own.size === 1 ? formatPhone([...own][0]) : '') };
}

/** The fields that stay the owner's. An emptied street asks for another address, any other emptied field is meant to be empty. */
export const typedFields = (typed: ReadonlySet<string>, shown: Contact): ReadonlySet<string> =>
  new Set([...typed].filter((key) => key !== 'street' || shown.street.trim()));
const keep = (shown: Contact, typed: ReadonlySet<string>): Partial<Contact> =>
  Object.fromEntries(CONTACT.filter((key) => typed.has(key)).map((key) => [key, shown[key]]));

/**
 * The address and phone after the owner chose another client. `typed` are the fields the owner has written in: they stay.
 * The client the form was opened with gets back what it had. When it isn't known what the chat said, any other gets nothing.
 */
export function refill(
  { form, said }: { form: BookingForm; said: Said | null }, shown: Contact, typed: ReadonlySet<string>, choice: Choice, card: Card | undefined,
): Contact {
  const kept = keep(shown, typed);
  if (isSameChoice(form, choice) && kept.street === undefined) return { ...contactOf(form), ...kept };
  return { ...(said ? fillFrom({ ...said, ...kept }, card) : NO_CONTACT), ...kept };
}

/** What to keep with the booking for the next time: the owner's own words count as said. */
export function saidWith(said: Said | null, shown: Contact, typed: ReadonlySet<string>): Said | undefined {
  const { phone, ...kept } = keep(shown, typedFields(typed, shown));
  return said ? { ...said, ...kept, ...(phone && { phone }) } : undefined;
}

/** Whether the owner has to say which address of the card it is. */
export const hasToPick = (said: Said | null, card: Card | undefined) =>
  !said?.street && Boolean(card?.places.length) && !(said && fillPlace(said, card!.places).street);

/** Where the address stands next to the client's card. `fromCard`: it was filled in from there. */
export function addressNote(place: Place, card: Card | undefined, fromCard: boolean): string {
  if (!card?.places.length || !place.street.trim()) return '';
  if (card.places.some((p) => samePlace(p, place))) {
    return fromCard ? 'Адрес из карточки Jobber. Проверьте, что он не изменился.' : 'Такой адрес уже есть в карточке Jobber.';
  }
  if (card.more) return '';
  const known = card.places.map(placeLine).join('; ');
  return card.places.length === 1 ? `В карточке Jobber другой адрес: ${known}. Этот добавлю как новый, старый останется.`
    : `В карточке Jobber другие адреса: ${known}. Этот добавлю как новый, старые останутся.`;
}

/** Whether booking will put this phone in the place of Thumbtack's number. */
export function replacesRelay(card: Card | undefined, phone: string, relay: string): boolean {
  const [ours, theirs] = [phone, relay].map(normalizePhone);
  const isIn = (phone: string) => Boolean(card?.phones.some((p) => normalizePhone(p) === phone));
  // A number of another lead is no reason to take this one out.
  return isUsPhone(ours) && theirs !== '' && ours !== theirs && isIn(theirs) && (!isIn(ours) || card!.own.includes(ours));
}

/** The end of a visit that takes this many minutes. */
export function endFrom(start: string, minutes: number): string {
  const at = nyMoment(start);
  return at === null ? '' : nyLocal(at + minutes * MINUTE);
}

/** The end at this clock time: past midnight when that makes a visit of reasonable length, else on the same day. */
export function endOn(start: string, time: string): string {
  if (nyMoment(start) === null || !time) return '';
  const date = start.slice(0, 10);
  const nextDay = `${new Date(Date.parse(date) + DAY).toISOString().slice(0, 10)}T${time}`;
  return Date.parse(`${nextDay}Z`) - Date.parse(`${start}Z`) <= LONGEST_NIGHT ? nextDay : `${date}T${time}`;
}

export const firstNameOf = (name: string) => name.trim().split(/\s+/)[0];

// The time is already New York's, so it's formatted as it stands.
const words = (locale: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options });
const LONG_DAY = { weekday: 'long', month: 'long', day: 'numeric' } as const;
const dayEn = words('en-US', LONG_DAY);
const dayRu = words('ru-RU', LONG_DAY);
const hourEn = words('en-US', { hour: 'numeric' });
const timeEn = words('en-US', { hour: 'numeric', minute: '2-digit' });

/** What the confirmation is made of. */
export type About = Pick<BookingForm, 'start' | 'phone' | keyof Place>;

type Line = 'date' | 'time' | 'address' | 'phone';
const LABELS: Record<Line, { en: string; ru: string }> = {
  date: { en: 'Date', ru: 'Дата' }, time: { en: 'Time', ru: 'Время' }, address: { en: 'Address', ru: 'Адрес' }, phone: { en: 'Phone', ru: 'Телефон' },
};
const LINES = Object.keys(LABELS) as Line[];

function addressLine(about: About): string {
  const [street, apt, city, state, zip] = [about.street, about.apt, about.city, about.state.toUpperCase(), about.zip].map((v) => v.trim());
  return [street, apt, city, [state, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

/** The value of each line, empty when it's left out. */
function valuesOf(about: About, language: 'en' | 'ru'): Record<Line, string> {
  const at = Date.parse(`${about.start}:00Z`);
  const time = (about.start.endsWith(':00') ? hourEn : timeEn).format(at).replace(/\s/g, ' ');
  return {
    date: (language === 'en' ? dayEn : dayRu).format(at),
    time: language === 'en' ? time : about.start.slice(11),
    address: about.street.trim() && addressLine(about),
    phone: isUsPhone(about.phone) ? formatPhone(normalizePhone(about.phone)) : '',
  };
}

/** The message to the customer and its translation. Empty without a time. */
export function confirmation(about: About): { en: string; ru: string } {
  if (nyMoment(about.start) === null) return { en: '', ru: '' };
  const write = (title: string, language: 'en' | 'ru') => {
    const values = valuesOf(about, language);
    return `${title}\n\n${LINES.filter((l) => values[l]).map((l) => `${LABELS[l][language]}: ${values[l]}`).join('\n')}`;
  };
  return { en: write('Your appointment is confirmed.', 'en'), ru: write('Запись подтверждена.', 'ru') };
}

/**
 * A message the owner edited, after the form changed: the lines about it are replaced.
 * `changed` is what the text may be wrong about: its line is gone or was rewritten, so the owner has to look.
 */
export function followVisit(text: string, was: About, is: About): { text: string; changed?: 'time' | 'address' | 'phone' } {
  const has = [was, is].map((v) => nyMoment(v.start) !== null);
  if (was.start !== is.start && !(has[0] && has[1])) return { text, changed: 'time' };
  if (!has[0]) return { text };
  const [before, after] = [was, is].map((v) => valuesOf(v, 'en'));
  let next = text;
  for (const line of LINES.filter((l) => before[l] !== after[l])) {
    const [old, now] = [before, after].map((v) => `${LABELS[line].en}: ${v[line]}`);
    const lines = next.split('\n');
    const at = before[line] && after[line] ? lines.indexOf(old) : -1;
    // Without such a line the owner's text says nothing about it.
    if (at < 0 && before[line] && line !== 'date' && line !== 'time' && !next.includes(`${LABELS[line].en}: `)) continue;
    if (at < 0) return { text, changed: line === 'date' || line === 'time' ? 'time' : line };
    lines[at] = now;
    next = lines.join('\n');
  }
  return { text: next };
}

const CONTACT_LINE = new RegExp(`^(?:${LABELS.address.en}|${LABELS.phone.en}): .*$`);

/** Our message without the customer's address and phone, for the AI and for finding other times in it. `contact` are those lines in Russian. */
export function splitContact(text: string): { rest: string; contact: string } {
  const lines = text.split('\n');
  const isContact = (l: string) => CONTACT_LINE.test(l);
  return {
    rest: lines.filter((l) => !isContact(l)).join('\n').trim(),
    contact: lines.filter(isContact).map((l) => LINES.reduce((t, k) => t.replace(`${LABELS[k].en}: `, () => `${LABELS[k].ru}: `), l)).join('\n'),
  };
}
