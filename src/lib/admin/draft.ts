import 'server-only';
import { askJson } from './ai';
import { AiError, type Part } from './aiError';
import type { AiModel } from './aiModels';
import { isUsPhone, LIMITS, nameOf, splitContact, type BookingForm } from './bookingForm';
import { normalizePhone } from './contacts';
import { autoPrompt, BOOKING_PROMPT, LAST_REMINDER, OWNER_WRITES, REMINDER, systemPrompt } from './draftRules';
import { isPhoto, type Lead } from './leads';
import { customerWords, fillTimes, IN_DRAFT, slotList, timeFlaws, visitLabel, type BookedVisit } from './offer';
import { photosForAi } from './photos';
import type { Rules } from './rules';
import { nyMoment, type Busy, type Slot } from './slots';

export interface Draft {
  reply: string;
  russian: string;
  /** What the owner should check in it. */
  warning?: string;
}
/** One of the replies to choose from. */
export interface Idea extends Draft {
  /** Where it leads, in Russian. */
  title: string;
}
type Raw = { reply?: unknown; russian?: unknown; offers?: unknown };

const OFFERS = { type: 'array', items: { type: 'string' }, description: 'Ids from "free_times". Empty when there are none.' };
const SCHEMA = {
  type: 'object',
  properties: { reply: { type: 'string' }, russian: { type: 'string' }, offers: OFFERS },
  required: ['reply', 'russian', 'offers'],
  additionalProperties: false,
};
/** Fields of their own: asked for a list, the AI often stops after one. */
const IDEAS = ['first', 'second', 'third'] as const;
const IDEAS_SCHEMA = {
  type: 'object',
  properties: Object.fromEntries(IDEAS.map((n) => [n, { ...SCHEMA, properties: { title: { type: 'string' }, ...SCHEMA.properties }, required: ['title', ...SCHEMA.required] }])),
  required: [...IDEAS],
  additionalProperties: false,
};
const MAX_PHOTOS = 4;

/** The visit scheduled from here, until it's over. Only while Jobber has it at the same time: the owner may move or cancel it there. */
function bookedVisit({ status, booking }: Lead, busy: Busy[]): BookedVisit | undefined {
  if (status !== 'booked' || !booking?.visitId || !booking.start || !booking.end) return undefined;
  const visit = { start: Date.parse(booking.start), end: Date.parse(booking.end), told: booking.message === 'sent' };
  const isThere = busy.some((b) => b.visitId === booking.visitId && b.start === visit.start && b.end === visit.end);
  return isThere && visit.end > Date.now() ? visit : undefined;
}

/** What the AI sees. The phone and address stay here: a reply doesn't need them. */
function describe(lead: Lead, photosAttached: number, slots: Slot[] | null, visit?: Slot): string {
  const all = [...lead.attachments, ...lead.messages.flatMap((m) => m.attachments)];
  return `<lead>\n${JSON.stringify({
    customer_first_name: lead.name === 'Без имени' ? '' : lead.name.split(/\s+/)[0],
    service: lead.category,
    request: lead.description,
    questionnaire: lead.details,
    preferred_times: lead.times,
    free_times: slots ? slotList(slots) : undefined,
    booked_visit: visit && visitLabel(visit),
    files_sent: all.length,
    photos_attached: photosAttached,
    conversation: lead.messages.map((m) => ({ from: m.from, sent_at: m.sentAt, text: m.from === 'business' ? splitContact(m.text).rest : m.text, files: m.attachments.length })),
  }, null, 1)}\n</lead>`;
}

/** The lead with its photos, and the same without them: the AI may refuse one. */
async function ask(lead: Lead, task: string, slots: Slot[] | null, visit?: Slot): Promise<{ content: Part[]; lighter?: Part[] }> {
  const photos = await photosForAi([...lead.attachments, ...lead.messages.flatMap((m) => m.attachments)].filter(isPhoto).slice(-MAX_PHOTOS));
  const content = (images: typeof photos): Part[] => [
    ...images.map((p) => ({ type: 'image' as const, jpeg: p })),
    { type: 'text', text: `${describe(lead, images.length, slots, visit)}\n\n${task}` },
  ];
  return { content: content(photos), lighter: photos.length ? content([]) : undefined };
}

const nowInNewYork = () =>
  `It is ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'full', timeStyle: 'short' })} in New York.`;
const idsOf = (offers: unknown): string[] => (Array.isArray(offers) ? offers.map(String) : []);

/** What the AI wrote, with the offered times put in. Null when a text is missing. */
function finish({ reply, russian, offers }: Raw, lead: Lead, slots: Slot[] | null, visit?: BookedVisit): Draft | null {
  if (typeof reply !== 'string' || !reply.trim() || typeof russian !== 'string') return null;
  const ids = idsOf(offers);
  const warning = timeFlaws({ reply, russian, offers: ids }, slots, customerWords(lead), visit).map((f) => IN_DRAFT[f]).join(' ');
  const written = (text: string, language: 'en' | 'ru') => fillTimes(text.trim(), ids, slots ?? [], language);
  return { reply: written(reply, 'en'), russian: written(russian, 'ru'), ...(warning && { warning }) };
}

/** The customer owes us an answer. Not once a visit is scheduled: then silence is fine. */
const isQuiet = (lead: Lead) => lead.status === 'open' && lead.messages.at(-1)?.from === 'business';
const WROTE_LAST = `The business wrote last. Unless the customer said goodbye or will write later themselves, this is a reminder. ${REMINDER}`;

const NO_REPLY = 'ИИ не смог написать черновик. Попробуйте ещё раз';

/** `slots` are the free visit times, null when the calendar isn't known. `busy` is what the calendar has. */
export async function draftReply(lead: Lead, rules: Rules, model: AiModel, wish: string, current: string, slots: Slot[] | null, busy: Busy[] = []): Promise<Draft> {
  const visit = bookedVisit(lead, busy);
  const task = [
    slots && nowInNewYork(),
    current && `<current_draft>\n${current}\n</current_draft>`,
    wish && `<owner_wish>\n${wish}\n</owner_wish>`,
    !current && isQuiet(lead) && WROTE_LAST,
    current ? 'Rewrite the current draft.' : 'Write the next reply to this customer.',
  ].filter(Boolean).join('\n\n');
  const draft = finish(await askJson<Raw>(model, {
    system: systemPrompt(rules, slots !== null, visit), schema: SCHEMA, ...(await ask(lead, task, slots, visit)),
  }), lead, slots, visit);
  if (!draft) throw new AiError(NO_REPLY);
  return draft;
}

/** Up to three different replies to choose from. `seen` are the ones the owner didn't like. */
export async function replyIdeas(lead: Lead, rules: Rules, model: AiModel, seen: string[], slots: Slot[] | null, busy: Busy[] = []): Promise<Idea[]> {
  const visit = bookedVisit(lead, busy);
  const task = [
    slots && nowInNewYork(),
    seen.length > 0 && `<already_seen>\n${JSON.stringify(seen, null, 1)}\n</already_seen>\n\nThe owner has seen these and wants different ones.`,
    isQuiet(lead) && `${WROTE_LAST}\nEach of the three asks a different question.`,
    'Write the three replies to choose from.',
  ].filter(Boolean).join('\n\n');
  const got = await askJson<Partial<Record<string, Raw & { title?: unknown }>> | null>(model, {
    system: systemPrompt(rules, slots !== null, visit, true), schema: IDEAS_SCHEMA, ...(await ask(lead, task, slots, visit)),
  });
  const list = IDEAS.flatMap((n) => {
    const idea = got?.[n] ?? {};
    const draft = finish(idea, lead, slots, visit);
    return draft ? [{ title: typeof idea.title === 'string' ? idea.title.trim().slice(0, 40) : '', ...draft }] : [];
  });
  const different = list.filter((idea, i) => list.findIndex((other) => other.reply === idea.reply) === i);
  if (!different.length) throw new AiError(NO_REPLY);
  return different;
}

/** What to do without the owner. An empty `reply` means keep silent. */
export interface Decision {
  reply: string;
  russian: string;
  /** Ids of the free times in the reply. */
  offers: string[];
  finished: boolean;
  reason: string;
}

const DECISION = {
  type: 'object',
  properties: { send: { type: 'boolean' }, finished: { type: 'boolean' }, reason: { type: 'string' }, reply: { type: 'string' }, russian: { type: 'string' } },
  required: ['send', 'finished', 'reason', 'reply', 'russian'],
  additionalProperties: false,
};
const DECISION_WITH_TIMES = {
  ...DECISION,
  properties: { ...DECISION.properties, offers: OFFERS, job_clear: { type: 'boolean', description: 'Whether nothing about the job is left to ask.' } },
  required: [...DECISION.required, 'offers', 'job_clear'],
};

type Kind = 'reply' | 'followup';
const SILENCE = 'Keep silent if the customer said they would write later, or if the next step is the owner\'s.';
const NO_TIMES = 'Don\'t name a visit time or mention any other day or time. Asking about mornings or afternoons in general is fine.';
function autoTask(lead: Lead, kind: Kind, off: boolean): string {
  if (kind === 'reply') return 'Answer this customer.';
  return [REMINDER, lead.auto?.followUps ? LAST_REMINDER : '', lead.auto?.remindOnly ? OWNER_WRITES : '', SILENCE, off ? '' : NO_TIMES].filter(Boolean).join('\n');
}

const LONGEST = 1200;
const amounts = (text: string) => [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)/g)].map((m) => Number(m[1].replace(/,/g, '')));

/** Checks that don't rely on the AI. Returns what is wrong with a message, for the owner. */
function flaw(reply: string, lead: Lead, rules: Rules): string {
  if (reply.length > LONGEST) return 'ИИ написал слишком длинный ответ, он не отправлен.';
  if (/\d{3}\W{0,3}\d{3}\W{0,2}\d{4}/.test(reply) || /\S@\S|https?:|www\./i.test(reply)) return 'В ответе ИИ был телефон, почта или ссылка, он не отправлен.';
  const known = new Set(amounts([...Object.values(rules), ...lead.messages.filter((m) => m.from === 'business').map((m) => m.text)].join('\n')));
  if (amounts(reply).some((a) => !known.has(a))) return 'ИИ назвал цену, которой нет в настройках, ответ не отправлен.';
  return '';
}

/**
 * Decides on a message nobody will check before it's sent. A reminder never offers times: its `slots` are null.
 * With 'off' nothing about times is asked of the AI or checked.
 */
export async function decide(lead: Lead, rules: Rules, model: AiModel, kind: Kind, times: Slot[] | null | 'off'): Promise<Decision> {
  const off = times === 'off';
  const slots = off ? null : times;
  const got = await askJson<Partial<Decision> & { send?: boolean; job_clear?: boolean }>(model, {
    system: autoPrompt(rules, off ? 'off' : slots !== null), schema: off ? DECISION : DECISION_WITH_TIMES,
    ...(await ask(lead, `${nowInNewYork()} ${autoTask(lead, kind, off)}`, slots)),
  });
  const reason = typeof got.reason === 'string' ? got.reason.trim().slice(0, 300) : '';
  const silent = (why: string): Decision => ({ reply: '', russian: '', offers: [], finished: true, reason: why });
  const reply = typeof got.reply === 'string' ? got.reply.trim() : '';
  if (got.send !== true || !reply) return silent(reason || 'ИИ решил не отвечать.');
  const offers = off ? [] : idsOf(got.offers);
  const russian = (got.russian ?? '').trim();
  const finished = got.finished === true;
  const [wrong] = [
    flaw(reply, lead, rules),
    ...(off ? [] : timeFlaws({ reply, russian, offers, auto: { clear: got.job_clear === true, finished } }, slots, customerWords(lead))),
  ].filter(Boolean);
  if (wrong) return silent(wrong);
  return { reply: fillTimes(reply, offers, slots ?? [], 'en'), russian: fillTimes(russian, offers, slots ?? [], 'ru'), offers, finished, reason };
}

const EXTRACTED = ['name', 'phone', 'street', 'apt', 'city', 'state', 'zip', 'start', 'title', 'notes'] as const;
/** `minutes` is a guess at the length of the visit, 0 when the work doesn't tell. */
export type Extracted = Pick<BookingForm, (typeof EXTRACTED)[number]> & { minutes: number; /** Hours of work agreed in the chat, 0 when none were named. */ hours: number };

const BOOKING = {
  type: 'object',
  properties: { ...Object.fromEntries(EXTRACTED.map((key) => [key, { type: 'string' }])), minutes: { type: 'integer' }, hours: { type: 'number' } },
  required: [...EXTRACTED, 'minutes', 'hours'],
  additionalProperties: false,
};

const [SHORTEST_VISIT, LONGEST_VISIT] = [30, 480];
function visitMinutes(value: unknown): number {
  const minutes = Number(value);
  return minutes >= SHORTEST_VISIT && minutes <= LONGEST_VISIT ? Math.ceil(minutes / 30) * 30 : 0;
}

const MOST_HOURS = 24;
function agreedHours(value: unknown): number {
  const hours = Math.round(Number(value) * 4) / 4;
  return hours > 0 && hours <= MOST_HOURS ? hours : 0;
}

/** Whether the customer wrote this number: the AI may take the business's, or make one up. */
function isWritten(phone: string, lead: Lead): boolean {
  const texts = [lead.description, ...lead.details.map((d) => d.answer), ...lead.messages.filter((m) => m.from === 'customer').map((m) => m.text)];
  return texts.some((text) => text.replace(/[^\p{L}\d]/gu, '').includes(normalizePhone(phone)));
}

const inNewYork = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'full', timeStyle: 'short' });

/**
 * What was agreed in the chat, for the booking form. Unlike a reply, this needs the address.
 * Thumbtack's number stays here: it isn't the customer's own.
 */
export async function extractBooking(lead: Lead, model: AiModel): Promise<Extracted> {
  const known = JSON.stringify({
    customer_name: nameOf(lead),
    address: lead.address,
    service: lead.category,
    request: lead.description,
    request_sent_at: inNewYork(lead.createdAt),
    questionnaire: lead.details,
    requested_times: lead.times.map((t) => ({ start: inNewYork(t.start), end: t.end && inNewYork(t.end) })),
    conversation: lead.messages.map((m) => ({ from: m.from, sent_at: inNewYork(m.sentAt), text: m.text })),
  }, null, 1);
  const got = await askJson<Record<string, unknown>>(model, {
    system: BOOKING_PROMPT, schema: BOOKING, content: [{ type: 'text', text: `<lead>\n${known}\n</lead>\n\n${nowInNewYork()} Fill in the form.` }],
  });
  const said = Object.fromEntries(EXTRACTED.map((key) => {
    const value = got?.[key];
    return [key, typeof value === 'string' ? value.trim().slice(0, LIMITS[key]) : ''];
  })) as Omit<Extracted, 'minutes' | 'hours'>;
  // Both sides must have agreed, so a customer writing alone hasn't settled anything.
  const answered = lead.messages.some((m) => m.from === 'business');
  return {
    ...said,
    phone: isUsPhone(said.phone) && isWritten(said.phone, lead) ? said.phone : '',
    state: /^[a-z]{2}$/i.test(said.state) ? said.state.toUpperCase() : '',
    zip: /^\d{5}(-\d{4})?$/.test(said.zip) ? said.zip : '',
    start: answered && (nyMoment(said.start) ?? 0) > Date.now() ? said.start : '',
    minutes: visitMinutes(got?.minutes),
    // Without a word from the business nothing was agreed.
    hours: answered ? agreedHours(got?.hours) : 0,
  };
}
