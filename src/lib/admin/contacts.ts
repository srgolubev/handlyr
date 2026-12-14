// Shared by the admin page and its API. No client data belongs in this repo:
// it is public. The real list lives in data/ on the server (gitignored).

export const REVIEW_URL = 'https://g.page/r/CZAXmeyU7f5eEAI/review';

export const STATUSES = ['ready', 'check', 'later', 'sent', 'reviewed', 'skipped'] as const;
export type Status = (typeof STATUSES)[number];

export interface Contact {
  id: string;
  name: string;
  /** 10-digit US number, or '' when there is none. */
  phone: string;
  /** Thumbtack thread, for clients whose real number we don't have. */
  chatUrl: string;
  job: string;
  /** Job date, YYYY-MM-DD, or ''. */
  date: string;
  message: string;
  note: string;
  status: Status;
  sentAt: string;
}

export type ContactInput = Omit<Contact, 'id' | 'sentAt'>;

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
}

export function formatPhone(p: string): string {
  return p ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : '';
}

export function smsHref(phone: string, message: string): string {
  return `sms:+1${phone}?&body=${encodeURIComponent(message)}`;
}

export function defaultMessage(name: string, job: string): string {
  const first = name.trim().split(/\s+/)[0] || 'there';
  const work = job.trim()
    ? `thanks again for having me over for the ${job.trim()}, hope everything is holding up well!`
    : 'thanks again for having me over, hope everything is holding up well!';
  return `Hi ${first}, it's Serge from Handlyr, ${work} If you have a minute, would you mind leaving me a short Google review? It really helps my small business: ${REVIEW_URL} Thank you!`;
}

const LIMITS = { name: 120, job: 300, note: 500, message: 1500 } as const;

/** Validates untrusted input. Returns an error message for the owner, or the clean fields. */
export function parseFields(
  raw: unknown,
): { error: string } | { fields: Partial<ContactInput> } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { error: 'Неверные данные' };
  const r = raw as Record<string, unknown>;
  const out: Partial<ContactInput> = {};

  for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    if (r[key] === undefined) continue;
    if (typeof r[key] !== 'string') return { error: 'Неверные данные' };
    const value = r[key].trim();
    if (value.length > LIMITS[key]) return { error: 'Слишком длинный текст' };
    out[key] = value;
  }
  if (out.name === '') return { error: 'Укажите имя' };
  if (out.message === '') return { error: 'Текст сообщения пустой' };

  if (r.phone !== undefined) {
    if (typeof r.phone !== 'string') return { error: 'Неверные данные' };
    out.phone = normalizePhone(r.phone);
    if (out.phone !== '' && !/^[2-9]\d{9}$/.test(out.phone)) {
      return { error: 'Нужен номер США из 10 цифр' };
    }
  }
  if (r.chatUrl !== undefined) {
    if (typeof r.chatUrl !== 'string') return { error: 'Неверные данные' };
    if (r.chatUrl !== '' && !/^https:\/\/www\.thumbtack\.com\/pro-inbox\/messages\/\d+$/.test(r.chatUrl)) {
      return { error: 'Неверная ссылка на чат Thumbtack' };
    }
    out.chatUrl = r.chatUrl;
  }
  if (r.date !== undefined) {
    if (typeof r.date !== 'string' || !/^(\d{4}-\d{2}-\d{2})?$/.test(r.date)) return { error: 'Неверная дата' };
    out.date = r.date;
  }
  if (r.status !== undefined) {
    if (!STATUSES.includes(r.status as Status)) return { error: 'Неверный статус' };
    out.status = r.status as Status;
  }
  return { fields: out };
}
