// Free visit times in replies. The AI picks ids from the list and writes {times}, the code writes the times.
// What else a reply says about time is checked here. In doubt the lead goes to the owner.
import type { Lead } from './leads';
import { nyDate, nyLocal, type Slot } from './slots';

const WRONG_TIME = 'ИИ назвал время, которого нет среди свободных, ответ не отправлен.';
const BOOKED = 'ИИ написал, что визит назначен, ответ не отправлен.';
const UNCLEAR_JOB = 'ИИ предложил время, хотя работа ещё не ясна, ответ не отправлен.';
/** The same for a draft: nothing was going to be sent. */
export const IN_DRAFT: Record<string, string> = {
  [WRONG_TIME]: 'ИИ назвал время, которого нет среди свободных. Проверьте его.',
  [BOOKED]: 'ИИ написал, что визит назначен. Проверьте это.',
};

const TIMES = '{times}';
const MAX_OFFERS = 3;
/** How far ahead a date in a message is looked for. The schedule settings allow no more. */
const FARTHEST = 60;

const ny = (options: Intl.DateTimeFormatOptions, locale = 'en-US') => new Intl.DateTimeFormat(locale, { timeZone: 'America/New_York', ...options });
const time24 = ny({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const LANGUAGES = {
  en: { day: ny({ weekday: 'long', month: 'long', day: 'numeric' }), time: ny({ hour: 'numeric', minute: '2-digit' }), at: ' at ', or: ' or ', near: ['today', 'tomorrow'], before: /\bon $/i },
  ru: { day: ny({ weekday: 'long', month: 'long', day: 'numeric' }, 'ru-RU'), time: time24, at: ', ', or: ' или ', near: ['сегодня', 'завтра'], before: /(?<![а-яё])(?:во?|на) $/i },
};
const shortDay = ny({ month: 'long', day: 'numeric' });

const idOf = ({ start }: Slot) => `${nyDate(start)}T${time24.format(start)}`;
const label = (at: number) => `${LANGUAGES.en.day.format(at)}, ${LANGUAGES.en.time.format(at)}`;
/** `told`: whether the customer got the confirmation. */
export interface BookedVisit extends Slot { told: boolean }
/** A booked visit, for the AI. */
export const visitLabel = ({ start, end }: Slot) =>
  ({ day: LANGUAGES.en.day.format(start), start: LANGUAGES.en.time.format(start), end: LANGUAGES.en.time.format(end) });
export const slotList = (slots: Slot[]) => slots.map((s) => ({ id: idOf(s), label: label(s.start) }));

/** Puts the offered times in place of {times}, the nearest days as "today" and "tomorrow". Without any the text stays as it is. */
export function fillTimes(text: string, offers: string[], slots: Slot[], language: keyof typeof LANGUAGES): string {
  const { day, time, at, or, near, before } = LANGUAGES[language];
  const today = nyDate(Date.now());
  const name = (start: number) => near[[today, addDays(today, 1)].indexOf(nyDate(start))] ?? day.format(start);
  const days = new Map<string, string[]>();
  for (const { start } of slots.filter((s) => offers.includes(idOf(s)))) days.set(name(start), [...(days.get(name(start)) ?? []), time.format(start)]);
  if (!days.size) return text;
  const written = [...days].map(([said, times]) => said + at + [times.slice(0, -1).join(', '), times.at(-1)].filter(Boolean).join(or)).join(or);
  return text.split(TIMES).reduce((done, rest) => {
    // Not "on today".
    const start = near.some((word) => written.startsWith(word)) ? done.replace(before, '') : done;
    return start + (/(?:^|[.!?]\s+|\n)$/.test(start) ? written[0].toUpperCase() + written.slice(1) : written) + rest;
  });
}

/** Why these offers can't be made, for the owner. Empty when all are free. */
export function takenFlaw(offers: string[], slots: Slot[] | null): string {
  const free = new Set((slots ?? []).map(idOf));
  return offers.every((id) => free.has(id)) ? '' : WRONG_TIME;
}

// --- Days and clock times in a text ---

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAY = '(?:sun|mon|tues|wednes|thurs|fri|satur)day';
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const UNIT = '(?:hours?|hrs?|minutes?|mins?|days?|weeks?|months?|years?|inch(?:es)?|feet|foot|ft|lbs?|pounds?|coats?|%)';
const DAY = new RegExp([
  String.raw`\b(?:(?<relative>day after tomorrow|tomorrow|today|tonight)|(?<loose>weekend|next week)|(?<weekday>${WEEKDAY})s?|(?<short>mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)`,
  String.raw`(?<month>${MONTH})\.? (?<date>\d{1,2})(?:st|nd|rd|th)?`,
  // Not "the 2nd floor", nor "3/4 plywood".
  String.raw`the (?<nth>\d{1,2})(?:st|nd|rd|th)(?= ?(?:$|[.,;!?]|at |in |if |works|would))`,
  String.raw`(?<=\b(?:on|come|\w+day,?) \(?)(?<m>\d{1,2})/(?<d>\d{1,2}))\b`,
].join('|'), 'gi');
const CLOCK = new RegExp([
  String.raw`\b(?<hour>\d{1,2})(?::(?<minute>\d\d))? ?(?:(?<half>[AaPp])\.? ?[Mm]\b|o'? ?clock)`,
  String.raw`\b(?<hour2>\d{1,2}):(?<minute2>\d\d)\b`, String.raw`\b(?<word>[Nn]oon|[Mm]idday|[Mm]idnight)\b`,
  // Not "after 2 or 3 hours" or "at 5 Example St".
  String.raw`(?<=(?<![Ll]ook(?:ing)? )\b(?:[Aa]t|[Aa]round|[Aa]fter|[Bb]efore) )(?<hour3>\d{1,2})\b(?![:/]|[.,]\d|(?: ?(?:-|or|to) ?\d+)?[ -]?${UNIT}|(?:-\d+)? (?!(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat))[A-Z])`,
].join('|'), 'g');

const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 24 * 3600_000).toISOString().slice(0, 10);
const relativeDays = (word: string) => (/^day/i.test(word) ? 2 : /^tomorrow/i.test(word) ? 1 : 0);
const tidy = (text: string) => text.replace(/[‘’]/g, "'").replace(/[‐-―]/g, '-').replace(/[^\S\n]+/g, ' ');

type DayParts = { weekday?: number; month?: number; date?: number };
function partsOf(g: Record<string, string | undefined>): DayParts {
  const [weekday, month, date] = [g.weekday ?? g.short, g.month, g.date ?? g.d ?? g.nth];
  return {
    weekday: weekday ? WEEKDAYS.indexOf(weekday.slice(0, 3).toLowerCase()) : undefined,
    month: month ? MONTHS.indexOf(month.slice(0, 3).toLowerCase()) : g.m ? Number(g.m) - 1 : undefined,
    date: date ? Number(date) : undefined,
  };
}
function isDay(key: string, { weekday, month, date }: DayParts): boolean {
  const day = new Date(key);
  return (weekday ?? day.getUTCDay()) === day.getUTCDay() && (month ?? day.getUTCMonth()) === day.getUTCMonth() && (date ?? day.getUTCDate()) === day.getUTCDate();
}

/** The nearest New York date with this weekday, month or day of the month. */
function nearest(parts: DayParts): string | undefined {
  for (let n = 0; n <= FARTHEST; n++) {
    const key = addDays(nyDate(Date.now()), n);
    if (isDay(key, parts)) return key;
  }
}

/** Days as New York dates, or as written when they aren't one date. */
function daysIn(text: string, byCustomer = false): string[] {
  return [...text.matchAll(DAY)].flatMap((m) => {
    const g = m.groups!;
    if (g.short && !byCustomer && /^[a-z]/.test(g.short)) return []; // "direct sun"
    if (g.relative) return addDays(nyDate(Date.now()), relativeDays(g.relative));
    return (!g.loose && nearest(partsOf(g))) || m[0].toLowerCase();
  });
}

/** Clock times as minutes from midnight: both halves of the day when AM or PM isn't said. */
function minutesOf({ groups }: RegExpMatchArray): number[] {
  const g = groups!;
  if (g.word) return [/^midnight/i.test(g.word) ? 0 : 720];
  const hour = Number(g.hour ?? g.hour2 ?? g.hour3);
  const minute = Number(g.minute ?? g.minute2 ?? 0);
  const morning = (hour % 12) * 60 + minute;
  if (g.half) return [morning + (/p/i.test(g.half) ? 720 : 0)];
  return hour > 12 ? [hour * 60 + minute] : [morning, morning + 720];
}
const clocksIn = (text: string) => [...text.matchAll(CLOCK)].map(minutesOf);

/** Everything the customer said, a message a line. "Tomorrow" becomes the date it meant that day. */
export function customerWords(lead: Lead): string {
  const dated = (text: string, sentAt: string) => text.replace(/\b(?:day after tomorrow|tomorrow|today|tonight)\b/gi, (word) =>
    shortDay.format(Date.parse(`${addDays(nyDate(Date.parse(sentAt)), relativeDays(word))}T12:00:00-05:00`)));
  return [
    dated(lead.description, lead.createdAt),
    ...lead.details.map((d) => dated(d.answer, lead.createdAt)),
    ...lead.messages.filter((m) => m.from === 'customer').map((m) => dated(m.text, m.sentAt)),
    ...lead.times.map((t) => label(Date.parse(t.start))),
  ].join('\n');
}

// --- Checking a reply ---

const VISIT = /\b(?:come|stop|swing|drop|visit|free|available|(?:can|could|shall|should) (?:I|we))\b/i;
/** Before the day: when the work is needed or something arrives, in a question or as the customer's own deadline. */
const NEEDED = /\b(?:deadline|done|need\w*|finish\w*|complete\w*|ready|arriv\w*|deliver\w*)\b/i;
const THEIR_DEADLINE = /\byou\b.*\b(?:hop\w+|need\w*|want\w*|like|looking)\b.*\b(?:by|before)(?: \w+)? $/i;
/** Turns such a sentence into an offer. */
const OUR_VISIT = /\b(?:come|stop|swing|drop|visit|free|available|how about|let's|would (?!you)|(?:me|us) to|(?:can|could|shall|should) (?:I|we)|(?:I|we)(?:'ll| will| can))\b/i;
/** When the customer wrote, not when we come. */
const THEY_WROTE = new RegExp([
  String.raw`\b(?:thanks|thank you) for (?:reaching out|your (?:message|request)) today\b`,
  String.raw`\b(?:checking in|following up) (?:on|about) your (?:request|message) from (?:today|${WEEKDAY})\b`,
].join('|'), 'i');
const ANSWERING = /\b(?:send|share|photos?|pictures?|reply|answer|get back|let you know|I'll confirm)\b/i;
const CONFIRMING = new RegExp([
  String.raw`\b(?:let me|I'll|I will|I (?:still )?(?:need|have) to)(?: need to| \w+)? (?:confirm|check)(?:\b[^.!?]*\b(?:schedule|calendar|availability|shortly|soon)\b|(?: it| that| this)?(?: first)?[.,!])`,
  String.raw`\bI(?:'ll| will) (?:be in touch\b[^.!?]* to confirm|get (?:it|that|this) confirmed)\b`,
].join('|'), 'i');
const OPEN = new RegExp([
  String.raw`\b(?:I (?:can|should be able to) (?:come|stop by|be there)|(?:I'm|I am) (?:\w+ )?(?:free|available)|I have (?:\w+ )?availability)\b.*\b(?:any ?time|whenever|all (?:day|week)|this (?:week|morning|afternoon|evening)|now|right away|in the (?:morning|afternoon|evening)|in (?:an?|\w+) (?:hours?|minutes?))\b`,
  String.raw`\{times\},? (?:or|and) (?:later|earlier|sooner|after|before|any|whenever)`,
].join('|'), 'i');
/** With the customer's own day or time these say that it's free. */
const FREE = /\bI can (?:come|stop by|be there)\b|\b(?:I'm|I am|is) (?:\w+ )?(?:free|available|open)\b|\bworks for me\b/i;
const CLAIM = new RegExp([
  String.raw`\b(?:you're|you are|it's|it is)(?: (?:all|now|already))* (?:booked|set for|on (?:the|my) (?:schedule|calendar))\b`,
  String.raw`(?:\b(?:is|are|been)|'s|'re)(?: (?:all|now|already))* (?:confirmed|scheduled)\b`, String.raw`\bappointment\b.* is (?:all )?set\b`,
  String.raw`^(?:\w+, )?(?:confirmed|booked)\b`, String.raw`\blocked in\b`, String.raw`\breserved\b`,
  String.raw`\bI(?:'ve| have)(?: just)? (?:booked|scheduled) you\b`, String.raw`\{times\} (?:is yours|it is(?=[.!,]|$))`,
].join('|'), 'i');
const NOT_YET = /\b(?:once|after|when|until|if|I'll|let me)\b/i;
/** A promise to come, whatever stands before it. */
const SEE_YOU = new RegExp(String.raw`(?<!\b(?:can|could) )\bsee you (?:then|there|soon|on|at|this|next|today|tonight|tomorrow|\{times\}|${WEEKDAY})|\bI(?:'ll| will) be there\b`, 'i');

function claimsBooked(sentence: string): boolean {
  const claim = CLAIM.exec(sentence);
  return !sentence.endsWith('?') && (SEE_YOU.test(sentence) || (claim !== null && !NOT_YET.test(sentence.slice(0, claim.index))));
}

/** With a clock time it's about the visit. */
function asksWhenNeeded(sentence: string): boolean {
  const before = sentence.slice(0, Math.max(0, sentence.search(DAY)));
  return sentence.search(CLOCK) < 0 && !OUR_VISIT.test(sentence) && (sentence.endsWith('?') ? NEEDED.test(before) : THEIR_DEADLINE.test(before));
}

const GREETING = /^\s*(?:hi|hello|hey|dear|good (?:morning|afternoon|evening)),? (\S+?)(?=\s*(?:[,.!:]|\n|$)| -)/i;

/**
 * The first day or clock time in a text that isn't this visit's, as written. Empty when there is none.
 * Start and end are New York times, 2026-12-29T10:00. In the greeting the customer's first name isn't a day: Sun, Wed.
 */
export function namesOtherTime(text: string, start: string, end: string, firstName = ''): string {
  const words = tidy(text)
    .replace(GREETING, (greeting, name: string) => (name.toLowerCase() === tidy(firstName).toLowerCase() ? '' : greeting))
    .replace(THEY_WROTE, '');
  const [from, to] = [start, end].map((at) => Number(at.slice(11, 13)) * 60 + Number(at.slice(14)));
  const clocks = [...words.matchAll(CLOCK)].map((m) => ({ said: m[0], at: minutesOf(m) }))
    .filter((c) => c.at.some((m) => m < 24 * 60)); // "at 45 Example St" isn't one
  // The end counts only next to the start.
  const known = clocks.some((c) => c.at.includes(from)) ? [from, to] : [from];
  const other = clocks.find((c) => !c.at.some((m) => known.includes(m)));
  if (other) return other.said;
  return [...words.matchAll(DAY)].find(({ groups }) => {
    const g = groups!;
    if (g.loose || (g.short && /^[a-z]/.test(g.short))) return false;
    return g.relative ? addDays(nyDate(Date.now()), relativeDays(g.relative)) !== start.slice(0, 10) : !isDay(start.slice(0, 10), partsOf(g));
  })?.[0] ?? '';
}

export interface Written {
  reply: string;
  russian: string;
  offers: string[];
  /** For a message nobody checks before it's sent. Missing for a draft. */
  auto?: { clear: boolean; finished: boolean };
}

/** What is wrong with what a reply says about time, before {times} is filled in. For the owner, the main thing first. `visit` is already booked: a draft may name it, and call it confirmed once the customer was told. */
export function timeFlaws({ reply, russian, offers, auto }: Written, slots: Slot[] | null, customerText: string, visit?: BookedVisit): string[] {
  const text = tidy(reply);
  const sentences = text.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim());
  const offered = offers.length > 0;
  const placed = [reply, russian].every((t) => t.split(TIMES).length === (offered ? 2 : 1) && !/[{}]/.test(t.replace(TIMES, '')));
  let wrong = !placed || offers.length > MAX_OFFERS || takenFlaw(offers, slots) !== '';

  // The owner's wish may name a time, so without a calendar the words of a draft aren't checked.
  let named = false;
  if (auto || slots) {
    const customer = tidy(customerText);
    const booked = visit ? [label(visit.start), label(visit.end)].join('\n') : '';
    const saidDays = [...daysIn(customer, true), ...daysIn(booked), ...(visit ? [nyDate(visit.start)] : [])];
    const saidClocks = clocksIn(`${customer}\n${booked}`).flat();
    const today = nyDate(Date.now());
    for (const sentence of sentences) {
      if (OPEN.test(sentence)) wrong = true;
      if (asksWhenNeeded(sentence)) {
        if (auto && !sentence.endsWith('?') && daysIn(sentence).some((d) => !saidDays.includes(d))) wrong = true;
        continue;
      }
      const answering = ANSWERING.test(sentence) && !VISIT.test(sentence);
      const days = daysIn(sentence.replace(THEY_WROTE, '')).filter((d) => !(answering && d === today));
      const clocks = clocksIn(sentence);
      if (days.length + clocks.length > 0) {
        named = true;
        if (auto && FREE.test(sentence)) wrong = true;
      }
      if (days.some((d) => !saidDays.includes(d)) || clocks.some((c) => !c.some((m) => saidClocks.includes(m)))) wrong = true;
    }
  }
  if (auto && (named || (offered && auto.finished)) && !CONFIRMING.test(text)) wrong = true;

  const isBooked = (s: string) => visit?.told === true && !s.includes(TIMES) && !namesOtherTime(s, nyLocal(visit.start), nyLocal(visit.end));
  return [
    wrong && WRONG_TIME,
    auto && offered && !auto.clear && UNCLEAR_JOB,
    sentences.some((s) => claimsBooked(s) && !isBooked(s)) && BOOKED,
  ].filter((f) => typeof f === 'string');
}
