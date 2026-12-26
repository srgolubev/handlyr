// The form for scheduling a lead in Jobber. Shared by the chat and the API.
import { normalizePhone } from './contacts';
import type { Booking, Lead } from './leads';
import { nyDate, nyLocal, nyMoment } from './slots';

export interface BookingForm {
  name: string;
  phone: string;
  street: string;
  apt: string;
  city: string;
  state: string;
  zip: string;
  /** New York time, 2026-12-29T10:00. */
  start: string;
  end: string;
  title: string;
  notes: string;
  /** Empty means a new client, null that nothing is chosen yet. */
  requestId: string | null;
  message: string;
}

/** The longest text of each field. */
export const LIMITS: Record<keyof BookingForm, number> = {
  name: 200, phone: 40, street: 300, apt: 300, city: 300, state: 40, zip: 10, start: 16, end: 16,
  title: 200, notes: 5000, requestId: 200, message: 16_000,
};
const FIELDS = Object.keys(LIMITS) as (keyof BookingForm)[];

/** What a job is made of. */
export const FIXED = ['name', 'phone', 'street', 'apt', 'city', 'state', 'zip', 'title', 'requestId'] as const;
/** Whether the job exists, or may exist. Then only the time, notes and message can still change. */
export const isFixed = (b?: Booking) => Boolean(b && (b.jobId || b.pending === 'job'));

/** The fields that can't change any more, when the form is for this request: what they made exists, or may exist. */
export function fixedFields(b: Booking | undefined, requestId: string | null): readonly (keyof BookingForm)[] {
  if (b?.visitId) return [...FIXED, 'start', 'end', 'notes'];
  if (isFixed(b)) return FIXED;
  const isOurClient = b?.form?.requestId === '' && (b.clientId || b.pending === 'client');
  return isOurClient && requestId === '' ? ['name', 'phone'] : [];
}

/** Whether this is the time of a visit that exists, or may exist. Its day may have passed. */
export const mayHavePassed = (start: string, b?: Booking) => Boolean(b && (b.visitId || b.pending === 'visit') && b.form?.start === start);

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
    if (typeof value !== 'string' || value.length > LIMITS[key]) return null;
    form[key] = value.trim();
  }
  return form as unknown as BookingForm;
}

/** Reads a finished form. A string says what's wrong. */
export function parseBooking(v: unknown, saved?: Booking): BookingForm | string {
  const form = readForm(v);
  if (!form) return 'Неверные данные';
  const [problem] = Object.values(bookingErrors(form, saved));
  return problem ?? { ...form, phone: normalizePhone(form.phone), state: form.state.toUpperCase() };
}

export interface JobberRequest {
  id: string;
  clientId: string;
  name: string;
  phones: string[];
  title: string;
  createdAt: string;
}

/** Thumbtack gave no name. */
const NAMELESS = 'Без имени';
export const nameOf = (lead: Lead) => (lead.name === NAMELESS ? '' : lead.name);

const NEAR = 60 * MINUTE;
/** A name to compare. */
export const sameText = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** The requests with the likely ones first, and the one that is clearly this lead's: the only one that matches at all. */
export function matchRequests(lead: Lead, all: JobberRequest[]): { list: JobberRequest[]; chosen: string } {
  const phone = normalizePhone(lead.phone);
  const name = sameText(nameOf(lead));
  const byPhone = all.filter((r) => phone && r.phones.some((p) => normalizePhone(p) === phone));
  const byName = all.filter((r) => name && sameText(r.name) === name
    && Math.abs(Date.parse(r.createdAt) - Date.parse(lead.createdAt)) <= NEAR);
  const likely = all.filter((r) => byPhone.includes(r) || byName.includes(r));
  const newest = [...all].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return {
    list: [...newest.filter((r) => likely.includes(r)), ...newest.filter((r) => !likely.includes(r))],
    chosen: likely.length === 1 ? likely[0].id : '',
  };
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

export interface About { name: string; start: string }

/**
 * A message the owner edited, for a new first name or start: the generated sentence in it is replaced.
 * Null when that sentence is gone, so the owner has to look at the text.
 */
export function followVisit(text: string, was: About, is: About): string | null {
  if (was.name === is.name && was.start === is.start) return text;
  const [before, after] = [was, is].map((v) => confirmation(v.name, v.start).en.replace('. See you then!', ''));
  return before && after && text.includes(before) ? text.replaceAll(before, () => after) : null;
}

/** The message to the customer and its translation. Empty without a time. */
export function confirmation(firstName: string, start: string): { en: string; ru: string } {
  if (nyMoment(start) === null) return { en: '', ru: '' };
  const at = Date.parse(`${start}:00Z`);
  const time = (start.endsWith(':00') ? hourEn : timeEn).format(at).replace(/\s/g, ' ');
  return {
    en: `Hi${firstName && ` ${firstName}`}, you're confirmed for ${dayEn.format(at)} at ${time}. See you then!`,
    ru: `Здравствуйте${firstName && `, ${firstName}`}! Визит подтверждён: ${dayRu.format(at)}, ${start.slice(11)}. До встречи!`,
  };
}
