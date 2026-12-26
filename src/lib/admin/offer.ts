// Free visit times in replies: the list for the AI, and the check of what it wrote.
// A refused reply goes to the owner, a wrong time goes to the customer: what is unclear is refused.
import type { Lead } from './leads';
import { nyDate, type Slot } from './slots';

const WRONG_TIME = 'ИИ назвал время, которого нет среди свободных, ответ не отправлен.';
const BOOKED = 'ИИ написал, что визит назначен, ответ не отправлен.';
/** The same for a draft: nothing was going to be sent. */
export const IN_DRAFT: Record<string, string> = {
  [WRONG_TIME]: 'ИИ назвал время, которого нет среди свободных. Проверьте его.',
  [BOOKED]: 'ИИ написал, что визит назначен. Проверьте это.',
};
const MAX_OFFERS = 3;
const DAY = 24 * 3600_000;
/** How far ahead a date in a message is looked for. The schedule settings allow no more. */
const FARTHEST = 60;

const ny = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...options });
const dayLabel = ny({ weekday: 'long', month: 'long', day: 'numeric' });
const shortDay = ny({ month: 'long', day: 'numeric' });
const timeLabel = ny({ hour: 'numeric', minute: '2-digit' });
const time24 = ny({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const label = (at: number) => `${dayLabel.format(at)}, ${timeLabel.format(at)}`;

export const slotList = (slots: Slot[]) =>
  slots.map(({ start }) => ({ id: `${nyDate(start)}T${time24.format(start)}`, label: label(start) }));

const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

// --- Reading days and clock times out of a message ---

/** `key` is the New York date, or the customer's or AI's own words when they don't mean one date. */
interface Mention { start: number; end: number; key: string; part: string }
/** `minutes` from midnight: both halves of the day when AM or PM isn't said, none when it can't be read. */
interface Clock { start: number; end: number; minutes: number[]; days: string[] }

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAY = '(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:days?)?';
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const PART = '(?:morning|afternoon|evening|night)';
const UNIT = '(?:hours?|hrs?|minutes?|mins?|days?|weeks?|months?|years?|inch(?:es)?|feet|foot|ft|lbs?|pounds?)';
const DAY_WORDS = new RegExp([
  String.raw`\b(?:(?<relative>day after tomorrow|tomorrow|today|tonight|this ${PART})`,
  String.raw`(?<week>(?:this|next) week(?:end)?|the weekend)`,
  String.raw`(?<next>next )?(?<weekday>${WEEKDAY})(?<later> next week)?`,
  String.raw`(?<month>${MONTH})\.? (?<date>\d{1,2})(?:st|nd|rd|th)?(?!:)(?:,? \d{4})?`,
  String.raw`(?<m>\d{1,2})/(?<d>\d{1,2})(?:/\d{2,4})?(?![ -]?${UNIT}\b)`,
  // Not "2nd floor" or "5th Ave".
  String.raw`(?<nth>\d{1,2})(?:st|nd|rd|th)(?= ?(?:$|[^\sa-z]|(?:at|on|between|from|or|and|works|in|${PART})\b)))\b`,
].join('|'), 'gi');

/** The nearest day that fits everything said about it. */
function nearest(weekday: number | undefined, month: number | undefined, date: number | undefined): string | undefined {
  const today = nyDate(Date.now());
  for (let n = 0; n <= FARTHEST; n++) {
    const key = addDays(today, n);
    const day = new Date(key);
    if ((weekday ?? day.getUTCDay()) === day.getUTCDay() && (month ?? day.getUTCMonth()) === day.getUTCMonth() && (date ?? day.getUTCDate()) === day.getUTCDate()) return key;
  }
}

function readDays(text: string): Mention[] {
  const found: (Mention & { weekday?: number; month?: number; date?: number; far?: boolean; fixed?: string })[] = [];
  for (const m of text.matchAll(DAY_WORDS)) {
    const g = m.groups!;
    const start = m.index;
    const end = start + m[0].length;
    const relative = g.relative?.toLowerCase();
    const day = {
      start, end, key: '', part: '',
      weekday: g.weekday ? WEEKDAYS.indexOf(g.weekday.slice(0, 3).toLowerCase()) : undefined,
      month: g.month ? MONTHS.indexOf(g.month.slice(0, 3).toLowerCase()) : g.m ? Number(g.m) - 1 : undefined,
      date: Number(g.date ?? g.d ?? g.nth) || undefined,
      far: Boolean(g.next || g.later || g.week),
      fixed: relative && addDays(nyDate(Date.now()), relative === 'tomorrow' ? 1 : relative.startsWith('day after') ? 2 : 0),
    };
    // "Tuesday, December 29" is one day.
    const last = found.at(-1);
    if (last && /^[ ,(]*(?:the )?$/.test(text.slice(last.end, start)) && (last.weekday === undefined) !== (day.weekday === undefined) && (last.date === undefined) !== (day.date === undefined)) {
      Object.assign(last, { end, weekday: last.weekday ?? day.weekday, month: last.month ?? day.month, date: last.date ?? day.date });
    } else found.push(day);
  }
  return found.map(({ start, end, weekday, month, date, far, fixed }) => {
    const words = text.slice(start, end).toLowerCase();
    // "Next Tuesday" means different days to different people.
    const key = fixed ?? (far && !date ? undefined : nearest(weekday, month, date)) ?? words;
    const part = /tonight/.test(words) ? 'evening'
      : new RegExp(PART).exec(words)?.[0]
        ?? new RegExp(`^,? (?:in the |at )?(${PART})`, 'i').exec(text.slice(end, end + 20))?.[1]
        ?? new RegExp(`(${PART}) (?:on |of )?$`, 'i').exec(text.slice(Math.max(0, start - 20), start))?.[1]
        ?? /\b(?:any ?time|all day|whenever)\b/i.exec(sentenceAt(text, start))?.[0];
    return { start, end, key, part: part?.toLowerCase().replace(/night/, 'evening').replace(/any ?time|all day|whenever/, 'any') ?? '' };
  });
}

const sentenceStart = (text: string, at: number) => Math.max(...['. ', '! ', '? ', '; '].map((stop) => text.lastIndexOf(stop, at))) + 1;
const sentenceAt = (text: string, at: number) => text.slice(sentenceStart(text, at), at) + text.slice(at).split(/[.!?;] /)[0];

const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const TIME_WORD = String.raw`(?:@|\b(?:(?:at|how about|what about)(?: about| around| exactly)?|by|around|before|after|from|between|till|until|past))`;
/** Before a number: it's a time whatever follows. */
const TIMELY = new RegExp(`${TIME_WORD} ?$`, 'i');
/** After a number: it isn't a count of things. */
const ENDS = new RegExp(`^ ?(?:$|[.,;:!?)]|-(?= ?\\d| )|-?ish\\b|(?:or|and|to|till|until|if|on|for|is|are|works?|should|would|could|sharp|then|today|tonight|tomorrow|this|that|in the ${PART}|${PART}|${WEEKDAY})\\b)`, 'i');
const NOT_TIME = new RegExp(`(?:\\$ ?|#|\\b(?:apt|apartment|unit|suite|ste|floor|size|all|these|those|of)\\.? )$`, 'i');
const MEASURED = new RegExp(`^(?:[ -]?${UNIT}\\b| ?(?:%|\\$|dollars?\\b))`, 'i');
const STREET = /^[A-Z]?(?: [A-Z0-9][\w'.]*){1,4} (?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Pl|Place|Dr|Drive|Ln|Lane|Ct|Court|Pkwy|Parkway|Ter|Terrace)\b/;
const HALF = new RegExp(String.raw`^(?: ?o'? ?clock)?(?: ?([ap])(?:\.m\.|\.? ?m\b)|([ap])\b| in the (${PART})\b)`, 'i');
const TOKEN = /\b(?:noon|midday|midnight|(?:half|quarter) (?:past|after|to|till|of)(?: \d+)?)\b|(?<![\w$#/]|\d\.)\d+(?:,\d{3})*(?:[:.]\d+)?/gi;
const LINK = /^ ?(?:-|or|to|and) ?$/i;

/** One kind of spelling: plain spaces, dashes and apostrophes, digits for hours. */
const tidy = (text: string) => text
  .replace(/^[ \t]*(?:\d{1,2}[.)]|[-*•])\s+/gm, '')
  .replace(/\s*\n\s*/g, '. ').replace(/\s+/g, ' ').replace(/[‐-―]/g, '-').replace(/[‘’]/g, "'")
  .replace(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, (w) => String(NUMBERS.indexOf(w.toLowerCase()) + 1))
  .replace(new RegExp(String.raw`(${TIME_WORD}) one\b(?! (?:of|point|time|more)\b)|\bone(?= ?(?:o'|[ap]\.?m\b|(?:or|to|-) ?\d))`, 'gi'), (_, before) => (before ? `${before} 1` : '1'))
  .replace(/\b(\d{1,2})[ -](?:(fifteen)|(thirty)|forty-?five)\b/gi, (_, h, quarter, half) => `${h}:${quarter ? 15 : half ? 30 : 45}`);

/** `bare` could be a time or a count: "Would 3 work?", "How many doors, 2 or 3?". */
type Kind = 'time' | 'bare' | 'count' | 'no';
/** What makes a bare number in the same sentence a time. */
const ABOUT_VISIT = /\b(?:com(?:e|ing)|visit|arriv\w+|appointment|schedule|availab\w+|(?<!feel )free|(?:what|which|start|best|good|another) time|works|work for you|\d works?)\b/i;

function readClocks(text: string, days: Mention[], sure: boolean): Clock[] {
  const numbers = [...text.matchAll(TOKEN)].filter((m) => !days.some((d) => m.index >= d.start && m.index < d.end)).map((m) => {
    const start = m.index;
    let end = start + m[0].length;
    const [before, after] = [text.slice(Math.max(0, start - 40), start), text.slice(end, end + 80)];
    const none = { start, end, kind: 'no' as Kind, minutes: [] as number[], firm: false };
    if (/^(?:half|quarter)/i.test(m[0])) return { ...none, kind: 'time' as Kind };
    if (/^[nm]/i.test(m[0])) return { ...none, kind: 'time' as Kind, minutes: [/^midnight/i.test(m[0]) ? 0 : 720] };

    const firm = TIMELY.test(before);
    const half = HALF.exec(after);
    let [hour, minute] = m[0].split(/[:.]/).map(Number);
    const split = /[:.]\d\d$/.test(m[0]);
    if (!split && /^\d{3,4}$/.test(m[0]) && (half || firm)) [hour, minute] = [Math.floor(hour / 100), hour % 100];
    minute ??= 0;
    if (!(hour <= 24 && minute < 60) || (/[:.]/.test(m[0]) && !split) || NOT_TIME.test(before) || /^:\d/.test(after)) return none;
    if (!half && (MEASURED.test(after) || STREET.test(after))) return none;
    if (hour === 0 && !split) return none;

    if (half) end += half[0].length;
    const pm = half && (half[1] ?? half[2] ?? (/^m/i.test(half[3]) ? 'a' : 'p')).toLowerCase() === 'p';
    const at = (hour % 12) * 60 + minute;
    const minutes = hour > 12 || hour === 0 ? [(hour % 24) * 60 + minute] : half ? [at + (pm ? 720 : 0)] : [at, at + 720];
    const kind: Kind = half || split || firm || /^(?: ?o'? ?clock|-?ish\b)/i.test(after) ? 'time' : ENDS.test(after) ? 'bare' : 'count';
    return { start, end, kind, minutes, firm: Boolean(half) || split || /\bat(?: \w+)? $/i.test(before) };
  });

  // "2 or 3 shelves", "from 2 to 4 hours": the first number is what the second one is.
  numbers.reduceRight((next, n) => {
    const linked = next && LINK.test(text.slice(n.end, next.start));
    if (linked && !n.firm && (next.kind === 'no' || (next.kind === 'count' && n.kind === 'bare'))) n.kind = next.kind;
    return n;
  }, undefined as (typeof numbers)[number] | undefined);
  // "10 AM or 2 for the visit": the second one is a time like the first.
  numbers.forEach((n, i) => {
    const last = numbers[i - 1];
    if (n.kind !== 'no' && last?.kind === 'time' && LINK.test(text.slice(last.end, n.start))) n.kind = 'time';
  });
  // The sentence, or the one before it, has to be about a day, a visit or a time.
  for (const n of numbers.filter((x) => x.kind === 'bare')) {
    const from = sentenceStart(text, n.start);
    const sentence = sentenceAt(text, n.start);
    const near = [...days, ...numbers.filter((x) => x.kind === 'time')];
    const since = from && sentenceStart(text, from - 2);
    if (!sure && (ABOUT_VISIT.test(sentence) || near.some((x) => x.start >= since && x.start < from + sentence.length))) n.kind = 'time';
  }
  return numbers.filter((n) => n.kind === 'time').map(({ start, end, minutes }) => ({ start, end, minutes, days: [] }));
}

const NEXT_TO = new RegExp(`^(?:[ ,)-]|\\b(?:at|between|from|around|by|in the|${PART})\\b)*$`, 'i');
const SAME_LIST = /^(?:[ ,-]|\b(?:or|and|to|at|around|about)\b)*$/i;
const ON_DAY = /^ (?:on |this )?(?:the )?$/i;
const DAY_LIST = /^(?:[ ,)-]|\b(?:or|and|to|on)\b)*$/i;

/** Gives each time the days it's said about: "Tuesday at 10 or 1", "10 AM on Tuesday or Wednesday". */
function pair(text: string, days: Mention[], clocks: Clock[]): void {
  const between = (a: { end: number }, b: { start: number }) => text.slice(a.end, b.start);
  const groups: Clock[][] = [];
  for (const c of clocks) {
    const last = groups.at(-1)?.at(-1);
    if (last && SAME_LIST.test(between(last, c))) groups.at(-1)!.push(c);
    else groups.push([c]);
  }
  /** Days named after their times. They aren't about the next ones. */
  const taken = new Set<Mention>();
  for (const [i, group] of groups.entries()) {
    const [first, last] = [group[0], group.at(-1)!];
    const before = days.findLastIndex((d) => d.end <= first.start);
    const next = days.findIndex((d) => d.start >= last.end);
    const own = new Set<Mention>();
    if (next >= 0 && ON_DAY.test(between(last, days[next]))) {
      const following = groups[i + 1]?.[0];
      for (let n = next; n < days.length; n++) {
        if (n > next && (!DAY_LIST.test(between(days[n - 1], days[n])) || (following && days[n].end <= following.start && NEXT_TO.test(between(days[n], following))))) break;
        own.add(days[n]);
        taken.add(days[n]);
      }
    }
    if (before >= 0 && (!own.size || (!taken.has(days[before]) && NEXT_TO.test(between(days[before], first))))) {
      own.add(days[before]);
      for (let n = before; n > 0 && !taken.has(days[n - 1]) && DAY_LIST.test(between(days[n - 1], days[n])); n--) own.add(days[n - 1]);
    }
    if (!own.size && next >= 0) own.add(days[next]);
    for (const c of group) c.days = [...own].map((d) => d.key);
  }
}

/** `sure` leaves out numbers that only might be times: the customer's words allow, they don't forbid. */
function read(raw: string, sure = false) {
  const text = tidy(raw);
  const days = readDays(text);
  const clocks = readClocks(text, days, sure);
  pair(text, days, clocks);
  return { text, days, clocks };
}

// --- Checking a reply ---

/** Next to a day these promise that it's free. */
const AVAILABLE = /\b(?:(?:can|could|will|'ll) (?:\w+ )?(?:come|do|make|be|stop|swing|start|fit)|(?<!feel )free|open|available|let's|(?:how|what) about|works?|see you)\b/i;

export function namesTime(reply: string): boolean {
  const { days, clocks } = read(reply);
  return days.length + clocks.length > 0;
}

/** What is wrong with the times in a reply, for the owner. Empty when nothing is. */
export function offerFlaw(reply: string, offers: string[], slots: Slot[] | null, customerText: string): string {
  const free = new Set(slotList(slots ?? []).map((s) => s.id));
  if (offers.length > MAX_OFFERS || offers.some((id) => !free.has(id))) return WRONG_TIME;
  const offered = offers.map((id) => ({ day: id.slice(0, 10), minute: Number(id.slice(11, 13)) * 60 + Number(id.slice(14)) }));

  const { text, days, clocks } = read(reply);
  if (offered.some((o) => !days.some((d) => d.key === o.day))) return WRONG_TIME;

  const said = customerText.split('\n').map((line) => read(line, true));
  const saidDays = said.flatMap((s) => s.days);
  const saidClocks = said.flatMap((s) => s.clocks);
  const isOffered = (day: string, c: Clock) => offered.some((o) => o.day === day && c.minutes.includes(o.minute));
  const isSaid = (day: string | undefined, c: Clock) => saidClocks.some((s) =>
    s.minutes.some((m) => c.minutes.includes(m)) && (!day || (s.days.length ? s.days : saidDays.map((d) => d.key)).includes(day)));
  if (clocks.some((c) => (c.days.length ? c.days.some((d) => !isOffered(d, c) && !isSaid(d, c)) : !isSaid(undefined, c)))) return WRONG_TIME;

  const vague = days.some((d) => (d.part || AVAILABLE.test(sentenceAt(text, d.start)))
    && !clocks.some((c) => c.days.includes(d.key) && isOffered(d.key, c))
    && !saidDays.some((s) => s.key === d.key && (!d.part || s.part === d.part)));
  return vague ? WRONG_TIME : '';
}

const BE = String.raw`(?:'s|'re| is| are| has been| have been)(?: (?:now|all|already|officially))*`;
const DAY_OR_THEN = String.raw`(?:(?:on |at |this |next )*(?:${WEEKDAY}|${MONTH}|today|tonight|tomorrow|\d+)|then|there|soon)\b`;
/** Ways to say that a visit is settled. "That time is booked" means the opposite. */
const SETTLED = new RegExp([
  String.raw`\b(?:you|it|that|visit|appointment)${BE} (?:booked|scheduled|reserved|locked in|on (?:the|my|our) (?:schedule|calendar))\b`,
  String.raw`\b(?:visit|appointment)\b[^,]{0,40}(?: is| has been) (?:booked|scheduled|set)\b`,
  String.raw`\w${BE} confirmed\b`, String.raw`^ ?(?:confirmed|booked)\b`, String.raw`(?<!(?:get|have) (?:it|that|this) )\bconfirmed for\b`,
  String.raw`${BE} set for ${DAY_OR_THEN}`, String.raw`\ball set for\b`, String.raw`\bwe(?:'re| are) (?:on|good|booked) for\b`,
  String.raw`\b(?:I|we)(?:'ve| have)?(?: just| already| now)? (?:booked|scheduled|confirmed|reserved) (?:you|your|it|that|the|\d+|${WEEKDAY}|tomorrow|today)\b`,
  String.raw`\b(?:have|got|put) you (?:down|in|on|booked|scheduled|confirmed)\b`, String.raw`(?:'ll| will) (?:book|schedule) you\b`,
  String.raw`(?<!\b(?:can|could) )\bsee(?:ing)? you ${DAY_OR_THEN}`, String.raw`\b(?:I|we)(?:'ll| will) be there\b`,
].join('|'), 'i');
const NOT_YET = /\b(?:once|when|whenever|until|till|if|unless|after|before|as soon as|whether|not)\b/i;

/** Only the owner confirms a visit. The complaint for the owner when a reply already does, else empty. */
export function bookedFlaw(reply: string): string {
  const { text, days } = read(reply);
  const promised = text.split(/[.!?;] /).some((sentence) => sentence.split(/, | but | and | so /).some((clause) => {
    const said = SETTLED.exec(clause) ?? (days.length ? /\byou(?:'re| are) all set\b/i.exec(clause) : null);
    return said && !NOT_YET.test(clause.slice(0, said.index));
  }));
  return promised ? BOOKED : '';
}

/** Everything the customer said, a message a line. "Tomorrow" becomes the date it meant that day. */
export function customerWords(lead: Lead): string {
  const dated = (text: string, sentAt: string) => text.replace(/\b(?:(day after tomorrow|tomorrow)|today|(tonight)|this (?=morning|afternoon|evening))/gi, (_, later, tonight) => {
    const days = !later ? 0 : /^day/i.test(later) ? 2 : 1;
    const date = shortDay.format(Date.parse(`${addDays(nyDate(Date.parse(sentAt)), days)}T12:00:00-05:00`));
    return tonight ? `${date} evening` : _.toLowerCase().startsWith('this') ? `${date} ` : date;
  });
  return [
    dated(lead.description, lead.createdAt),
    ...lead.details.map((d) => dated(d.answer, lead.createdAt)),
    ...lead.messages.filter((m) => m.from === 'customer').map((m) => dated(m.text, m.sentAt)),
    ...lead.times.flatMap((t) => [t.start, t.end]).filter(Boolean).map((t) => label(Date.parse(t))),
  ].join('\n');
}
