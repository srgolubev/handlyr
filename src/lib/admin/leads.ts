// Thumbtack leads, shared by the admin page and the API.
// Event format: the "webhooks" section of https://api.thumbtack.com/docs/thumbtack_api_latest.json

import type { BookingForm, Said } from './bookingForm';
import type { ProfileId } from './rules';

/** Staging is Thumbtack's sandbox. */
export type TtEnv = 'production' | 'staging';

export const LEAD_STATUSES = ['open', 'booked', 'done', 'lost', 'archived'] as const;
/** 'archived' is for old leads loaded by hand. Thumbtack doesn't know about it. */
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export interface Attachment {
  name: string;
  url: string;
}

export interface Message {
  id: string;
  from: 'customer' | 'business';
  text: string;
  sentAt: string;
  attachments: Attachment[];
  /** Russian translation. */
  ru?: string;
}

/** The first reply Claude would have sent in trial mode, or why it would have kept silent. */
export interface Trial {
  at: string;
  reply?: string;
  russian?: string;
  silent?: string;
}

export interface AutoEntry {
  at: string;
  kind: 'reply' | 'followup' | 'stopped' | 'owner';
  /** Why it stopped, for the owner. */
  note?: string;
}

/** Automatic replies to one customer. Exists only for leads that came while they were on. */
export interface Auto {
  replies: number;
  followUps: number;
  /** Customer messages already taken into account. */
  seen: string[];
  /** Our automatic messages. Any other message from the business means somebody else answered. */
  sent: { id: string; text: string }[];
  replyAt?: string;
  followUpAt?: string;
  /** Set right before sending. Still there later: nobody knows whether the message left. */
  sending?: string;
  /** Failed attempts in a row. */
  tries?: number;
  /** Over for this customer, until the owner writes to them. */
  stopped?: boolean;
  /** The owner answers here. The AI only reminds a customer who went quiet. */
  remindOnly?: true;
  /** The owner switched the AI off in this chat. Nothing brings it back. */
  off?: true;
  /** Since when the owner has to take over. */
  handoffAt?: string;
  log: AutoEntry[];
}

/** A visit scheduled in Jobber from here. */
export interface Booking {
  /** When the first attempt began. */
  at: string;
  /** What the owner last pressed the button with. */
  form?: BookingForm;
  /** What the chat said about the address and phone. Missing in bookings from before it was kept. */
  said?: Said;
  /** The step that was started and has no answer yet. */
  pending?: 'client' | 'property' | 'job' | 'visit';
  /** When that step began. */
  pendingAt?: string;
  clientId?: string;
  /** What `propertyId` stands for. */
  address?: string;
  propertyId?: string;
  jobId?: string;
  jobUrl?: string;
  visitId?: string;
  start?: string;
  end?: string;
  /** The confirmation to the customer. */
  message?: 'sending' | 'sent' | 'unknown';
}

export interface Lead {
  /** Thumbtack negotiationID. */
  id: string;
  /** Our Thumbtack profile the customer wrote to. Missing when Thumbtack didn't say. */
  business?: string;
  name: string;
  phone: string;
  category: string;
  description: string;
  descriptionRu?: string;
  address: string;
  details: { question: string; answer: string }[];
  /** Russian translations of the questions and answers, by the original text. */
  detailsRu?: Record<string, string>;
  /** Times the customer proposed or booked: ISO start and, when known, end. */
  times: { start: string; end: string }[];
  attachments: Attachment[];
  estimate: string;
  leadPrice: string;
  createdAt: string;
  messages: Message[];
  status: LeadStatus;
  /** When the owner last dealt with the lead here. Thumbtack may not send us our own replies. */
  answeredAt: string;
  /** When the status last changed here. */
  statusAt?: string;
  /** Who called it off, for a lost lead. */
  lostBy?: 'customer' | 'pro';
  /** Thumbtack hasn't accepted the current status yet. */
  unsent?: boolean;
  /** Whose reply rules the owner chose for this lead. */
  rules?: ProfileId;
  trial?: Trial;
  auto?: Auto;
  /** The customer booked a time slot right in the request. */
  slotBooked?: boolean;
  booking?: Booking;
  /** Everything up to this moment was seen by the owner in this chat. */
  readAt?: string;
  /** The owner put the chat back among the unread ones. */
  markedUnread?: true;
}

/** The customer's newest message, empty when there is none. */
export const lastFromCustomer = (l: Lead): string => l.messages.findLast((m) => m.from === 'customer')?.id ?? '';

/** Whether a visit can still be scheduled in Jobber, or one is there and the status and message are left to do. */
export const isBookable = (l: Lead) => (l.booking?.visitId
  ? l.status === 'open' && !l.booking.message
  : l.status === 'open' || l.status === 'booked');

/** What the owner should know about the confirmation of a scheduled visit. Empty when it's fine. */
export function confirmationProblem(l: Lead): string {
  const { visitId, form, message } = l.booking ?? {};
  if (!visitId || !form?.message || message === 'sent') return '';
  const ours = l.messages.filter((m) => m.from === 'business');
  // It may turn up in the chat later.
  if (message) return ours.some((m) => m.text === form.message) ? '' : 'Не знаю, дошло ли подтверждение. Проверьте чат Thumbtack.';
  return ours.some((m) => m.sentAt > (l.statusAt ?? l.booking!.at)) ? '' : 'Подтверждение клиенту не отправлено. Напишите ему в чате.';
}

/** The status in Thumbtack's words. The customer may see it in their chat too. */
export function thumbtackStatus(l: Lead): string {
  if (l.status === 'lost') return l.lostBy === 'pro' ? 'pro_cancel' : 'customer_cancel';
  return { open: 'not_scheduled', booked: 'appt_scheduled', done: 'job_complete', archived: 'not_scheduled' }[l.status];
}

export interface Review {
  id: string;
  leadId: string;
  name: string;
  rating: number;
  text: string;
  createdAt: string;
}

export interface LeadData {
  leads: Lead[];
  reviews: Review[];
  lastEventAt: string;
}

export const emptyLeadData = (): LeadData => ({ leads: [], reviews: [], lastEventAt: '' });

export type LeadEvent =
  | { kind: 'lead'; lead: Omit<Lead, 'messages' | 'status' | 'answeredAt' | 'statusAt' | 'lostBy' | 'unsent' | 'rules' | 'descriptionRu' | 'detailsRu' | 'trial' | 'auto' | 'booking' | 'readAt' | 'markedUnread'> }
  | { kind: 'message'; leadId: string; name: string; message: Message }
  | { kind: 'review'; review: Review }
  | { kind: 'ignored' };

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v.slice(0, 100).map(obj) : []);
const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
// IDs are 64-bit, so they only survive JSON as strings.
const id = (v: unknown): string => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : '');
const time = (v: unknown): string => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? '' : new Date(t).toISOString();
};
/** Files without an ending come from text messages and are nearly always photos. */
export const isPhoto = ({ name }: Attachment) => /\.(jpe?g|png|webp|gif|hei[cf])$/i.test(name) || !/\.\w{2,4}$/.test(name);

const files = (v: unknown): Attachment[] =>
  arr(v)
    .map((a) => ({ name: str(a.fileName) || str(a.description) || 'Файл', url: str(a.url, 2000) }))
    .filter((a) => a.url.startsWith('https://'));

function parseTimes(request: Raw): Lead['times'] {
  const booking = obj(request.booking);
  const start = time(booking.start);
  if (start) {
    const minutes = typeof booking.duration === 'number' ? booking.duration : 0;
    return [{ start, end: minutes > 0 ? new Date(Date.parse(start) + minutes * 60_000).toISOString() : '' }];
  }
  return arr(request.proposedTimes)
    .map((t) => ({ start: time(t.start), end: time(t.end) }))
    .filter((t) => t.start);
}

/** Reads a message, in the form both the webhooks and the API use. */
export function parseMessage(data: Record<string, unknown>, now: string): Message | null {
  const messageId = id(data.messageID);
  const from = data.from === 'Business' ? 'business' : data.from === 'Customer' ? 'customer' : null;
  if (!messageId || !from) return null;
  return { id: messageId, from, text: str(data.text, 20_000), sentAt: time(data.sentAt) || now, attachments: files(data.attachments) };
}

/** Adds the messages we don't have yet, in time order. */
export function mergeMessages(known: Message[], added: Message[]): Message[] {
  const ids = new Set(known.map((m) => m.id));
  const fresh = added.filter((m) => !ids.has(m.id));
  return fresh.length ? [...known, ...fresh].sort((a, b) => a.sentAt.localeCompare(b.sentAt)) : known;
}

/** Reads a Thumbtack webhook body. Null means it isn't in the format we know. */
export function parseEvent(body: unknown, now: string): LeadEvent | null {
  // The API wraps events as { event, data }. Webhooks made in the Thumbtack
  // account have been seen to send the bare data, so the type is then guessed.
  const wrapped = 'data' in obj(body);
  const data = wrapped ? obj(obj(body).data) : obj(body);
  const type = wrapped ? str(obj(obj(body).event).eventType).toLowerCase()
    : data.reviewID ? 'reviewcreated'
      : data.messageID ? 'messagecreated'
        : data.negotiationID && data.request ? 'negotiationcreated'
          : '';
  const leadId = id(data.negotiationID);

  if (type.startsWith('negotiationcreated')) {
    if (!leadId) return null;
    const customer = obj(data.customer);
    const request = obj(data.request);
    const place = obj(request.location);
    const estimate = obj(data.estimate);
    return {
      kind: 'lead',
      lead: {
        id: leadId,
        business: str(obj(data.business).name) || undefined,
        name: [str(customer.firstName, 100), str(customer.lastName, 100)].filter(Boolean).join(' ') || 'Без имени',
        phone: str(customer.phone, 40),
        category: str(obj(request.category).name),
        description: str(request.description, 5000),
        address: [place.address1, place.address2, place.city, [str(place.state), str(place.zipCode)].filter(Boolean).join(' ')]
          .map((p) => str(p)).filter(Boolean).join(', '),
        details: arr(request.details)
          .map((d) => ({ question: str(d.question), answer: str(d.answer, 2000) }))
          .filter((d) => d.answer),
        times: parseTimes(request),
        slotBooked: time(obj(request.booking).start) ? true : undefined,
        attachments: files(request.attachments),
        estimate: str(estimate.total, 100),
        leadPrice: str(data.leadPrice, 100),
        createdAt: time(data.createdAt) || now,
      },
    };
  }

  if (type.startsWith('message')) {
    const message = parseMessage(data, now);
    if (!leadId || !message) return null;
    return { kind: 'message', leadId, name: str(obj(data.customer).displayName, 200), message };
  }

  if (type.startsWith('reviewcreated')) {
    const reviewId = id(data.reviewID);
    if (!reviewId) return null;
    return {
      kind: 'review',
      review: {
        id: reviewId, leadId, name: str(data.reviewerName, 200),
        rating: typeof data.rating === 'number' ? data.rating : 0,
        text: str(data.reviewText, 10_000), createdAt: time(data.createTime) || now,
      },
    };
  }

  return type && wrapped ? { kind: 'ignored' } : null;
}

/** Finds lead numbers in pasted text: Thumbtack links carry them, sometimes several times. */
export const leadIds = (text: string): string[] => [...new Set(text.match(/(?<!\d)\d{15,20}(?!\d)/g) ?? [])];

/** Adds an event to the list. Thumbtack may repeat events, so this must be safe to run twice. */
export function applyEvent(data: LeadData, event: LeadEvent, now: string): LeadData {
  const next = { ...data, lastEventAt: now };
  if (event.kind === 'lead') {
    const known = data.leads.find((l) => l.id === event.lead.id);
    const lead: Lead = {
      messages: [], status: 'open', answeredAt: '', ...known, ...event.lead,
    };
    next.leads = known ? data.leads.map((l) => (l === known ? lead : l)) : [lead, ...data.leads];
  } else if (event.kind === 'message') {
    const { leadId, message } = event;
    // A message can arrive before its lead, or for a lead older than this page.
    const lead: Lead = data.leads.find((l) => l.id === leadId) ?? {
      id: leadId, name: event.name || 'Без имени', phone: '', category: '', description: '', address: '', details: [],
      times: [], attachments: [], estimate: '', leadPrice: '', createdAt: message.sentAt, messages: [], status: 'open', answeredAt: '',
    };
    if (lead.messages.some((m) => m.id === message.id)) return next;
    const updated = unarchive({ ...lead, messages: mergeMessages(lead.messages, [message]) });
    next.leads = [updated, ...data.leads.filter((l) => l.id !== leadId)];
  } else if (event.kind === 'review') {
    next.reviews = [event.review, ...data.reviews.filter((r) => r.id !== event.review.id)];
  }
  return next;
}

const latest = (times: string[]) => times.reduce((a, b) => (b > a ? b : a), '');

export const lastActivity = (l: Lead) => latest([l.createdAt, ...l.messages.map((m) => m.sentAt)]);

/** Brings an archived lead back once anyone writes in it again. */
export const unarchive = (l: Lead): Lead =>
  l.status === 'archived' && l.messages.some((m) => m.sentAt > l.answeredAt) ? { ...l, status: 'open' } : l;

export const isAutoSent = (l: Lead, m: Message) =>
  m.from === 'business' && Boolean(l.auto?.sent.some((s) => s.id === m.id || s.text === m.text.trim()));

export const autoEntryText = (e: AutoEntry) => (
  e.kind === 'reply' ? 'ИИ ответил клиенту.' : e.kind === 'followup' ? 'ИИ отправил напоминание.' : e.kind === 'owner' ? 'Вы ответили сами. ИИ только напомнит, если клиент замолчит.' : `ИИ остановился. ${e.note ?? ''}`.trim()
);

/** Ends automatic replies to this customer. `handoff` puts the lead among the ones to answer. */
export function stopAuto(l: Lead, note: string, handoff = false): Lead {
  if (!l.auto || l.auto.stopped) return l;
  const at = new Date().toISOString();
  return {
    ...l,
    auto: {
      ...l.auto, stopped: true, replyAt: undefined, followUpAt: undefined, sending: undefined,
      handoffAt: handoff ? at : undefined, log: [...l.auto.log, { at, kind: 'stopped', note }],
    },
  };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** After our last message, then after the first reminder. */
const FOLLOW_UPS = [2 * HOUR, 24 * HOUR];
const nyHour = (ms: number) => Number(new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }));
/** Reminders wait for the day: 8 AM to 10 PM in New York. */
function daytime(ms: number): number {
  let t = ms;
  while (nyHour(t) < 8 || nyHour(t) >= 22) t += 5 * MINUTE;
  return t;
}
/** When to remind of a message sent `from`, with `done` reminders behind. Missing when there were enough. */
export const nextFollowUp = (done: number, from: number, wait = FOLLOW_UPS[done]): string | undefined =>
  (done < FOLLOW_UPS.length ? new Date(daytime(from + wait)).toISOString() : undefined);

/** When to remind in a chat where the owner answers. Missing while the customer's word is the last. */
export function ownReminder(l: Lead): string | undefined {
  const last = l.messages.at(-1);
  if (!l.auto || last?.from !== 'business') return undefined;
  return nextFollowUp(l.auto.followUps, Date.parse(last.sentAt), isAutoSent(l, last) ? undefined : FOLLOW_UPS[0]);
}

/** The owner wrote to the customer. From now on the AI only reminds. Call it with the message already in the chat. */
export function ownerWrote(l: Lead): Lead {
  const { auto } = l;
  if (!auto || auto.off || l.status !== 'open' || l.booking || l.slotBooked || auto.followUps >= FOLLOW_UPS.length) return stopAuto(l, 'Вы ответили сами.');
  const next: Lead = {
    ...l,
    auto: {
      ...auto, stopped: undefined, remindOnly: true, handoffAt: undefined, replyAt: undefined, tries: undefined,
      log: auto.remindOnly && !auto.stopped ? auto.log : [...auto.log, { at: new Date().toISOString(), kind: 'owner' }],
    },
  };
  return { ...next, auto: { ...next.auto!, followUpAt: ownReminder(next) } };
}

/** True when the customer wrote last, or the AI left the rest to the owner. Also for closed leads: they may come back. */
export function needsReply(l: Lead): boolean {
  if (l.auto?.handoffAt) {
    const own = l.messages.filter((m) => m.from === 'business' && !isAutoSent(l, m)).map((m) => m.sentAt);
    if (l.auto.handoffAt > latest([l.answeredAt, ...own])) return true;
  }
  const customer = l.messages.filter((m) => m.from === 'customer').map((m) => m.sentAt);
  const ours = l.messages.filter((m) => m.from === 'business').map((m) => m.sentAt);
  return latest([l.createdAt, ...customer]) > latest([l.answeredAt, ...ours]);
}

/** Until when the owner knows the chat: from opening it here, or from answering anywhere. The AI's answers don't count. */
export const knownUntil = (l: Lead): string =>
  latest([l.readAt ?? '', l.answeredAt, ...l.messages.filter((m) => m.from === 'business' && !isAutoSent(l, m)).map((m) => m.sentAt)]);

/** What the owner hasn't seen: customer messages, a new request, or the AI handing the chat over. */
export function unreadCount(l: Lead): number {
  const known = knownUntil(l);
  const messages = l.messages.filter((m) => m.from === 'customer' && m.sentAt > known).length;
  return messages || (l.markedUnread || l.createdAt > known || (l.auto?.handoffAt ?? '') > known ? 1 : 0);
}

export const unreadChats = (leads: Lead[]): number => leads.filter((l) => unreadCount(l) > 0).length;

/** The newest moment there is to see in the chat. */
export const newest = (l: Lead): string => latest([lastActivity(l), l.auto?.handoffAt ?? '']);

/** `upTo` is what the page was showing: a message that came later stays unread. */
export function markRead(l: Lead, upTo: string): Lead {
  const end = newest(l);
  return { ...l, readAt: latest([l.readAt ?? '', upTo < end ? upTo : end]), markedUnread: undefined };
}

/** Questions and answers of the request without a translation. Numbers and ZIP codes don't need one. */
export const untranslatedDetails = (l: Lead): string[] =>
  [...new Set(l.details.flatMap((d) => [d.question, d.answer]))].filter((t) => /\p{L}/u.test(t) && l.detailsRu?.[t] === undefined);

/** Customer and own texts that have no translation yet. */
export const untranslated = (l: Lead): number =>
  l.messages.filter((m) => m.text && m.ru === undefined).length + (l.description && l.descriptionRu === undefined ? 1 : 0) + untranslatedDetails(l).length;

/** Nobody from the business has written to this customer yet. */
export const isNewRequest = (l: Lead): boolean => l.status === 'open' && needsReply(l) && !l.messages.some((m) => m.from === 'business');

export type LeadTab = 'reply' | 'waiting' | 'booked' | 'done' | 'lost' | 'archived';
export function tabOf(l: Lead): LeadTab {
  if (needsReply(l)) return 'reply';
  return l.status === 'open' ? 'waiting' : l.status;
}
