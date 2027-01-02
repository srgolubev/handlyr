// Which closed Jobber jobs bring somebody to the review-request list, and what the entry looks like.
import { defaultMessage, normalizePhone, parseFields, type Contact } from './contacts';
import { COMPUTER_JOB } from './rules';
import { nyDate, nyLocal } from './slots';

/** The owner's choice: only work done from this New York day on. */
const START = '2027-01-01';
const [MAX_JOB, MAX_NOTE] = [300, 500];

export interface JobberClient {
  /** Base64 of gid://Jobber/Client/<digits>. */
  id: string;
  name: string;
  phones: { number: string; normalizedPhoneNumber: string | null; primary: boolean }[];
}
export interface JobRecord {
  id: string;
  title: string | null;
  startAt: string | null;
  createdAt: string;
  completedAt: string | null;
  jobStatus: string;
  total: number;
  client: JobberClient | null;
}

export const isClosed = (j: JobRecord) => j.jobStatus === 'archived' && j.completedAt !== null;
const dayOf = (j: JobRecord) => nyDate(Date.parse(j.startAt ?? j.completedAt ?? j.createdAt));

/** Work from before the list may hide behind these: nobody knows when the visit was. */
const isOldUndated = (j: JobRecord) => !j.startAt && nyDate(Date.parse(j.createdAt)) < START;

/** Dots and case don't matter: "Alex S." is "alex s". */
const wordsOf = (name: string) => name.replace(/\./g, '').trim().toLowerCase().split(/\s+/).filter(Boolean);
const isShort = (words: string[]) => words.length < 2 || words[words.length - 1].length === 1;
/** Empty for a first name alone or with an initial: it says too little about who it is. */
const fullName = (name: string) => (isShort(wordsOf(name)) ? '' : wordsOf(name).join(' '));

/** Whether two names may be one person's: "Alex", "Alex S." or "Alex J. Sample" for "Alex Sample". */
function isLike(one: string, other: string): boolean {
  const [a, b] = [wordsOf(one), wordsOf(other)];
  if (!a.length || a[0] !== b[0]) return false;
  if (a.length === 1 || b.length === 1) return true;
  const [lastA, lastB] = [a[a.length - 1], b[b.length - 1]];
  return lastA === lastB || (isShort(a) && lastB.startsWith(lastA)) || (isShort(b) && lastA.startsWith(lastB));
}
/** For the end of a sentence. */
const named = (name: string) => name.trim().slice(0, 40).replace(/[\s.]+$/, '');

/** The client's US numbers, the primary one first. */
const phonesOf = (c: JobberClient) => [...c.phones].sort((a, b) => Number(b.primary) - Number(a.primary))
  .map((p) => ({ phone: normalizePhone(p.normalizedPhoneNumber || p.number), primary: p.primary }))
  .filter((p) => /^[2-9]\d{9}$/.test(p.phone));

const entryId = (c: JobberClient) => {
  const digits = /^gid:\/\/Jobber\/Client\/(\d+)$/.exec(atob(c.id))?.[1];
  if (!digits) throw new Error('Unexpected Jobber client id');
  return `jobber-${digits}`;
};

/** Jobs by person. Thumbtack makes a new Jobber card for each request, so one person may have several. */
function byPerson(jobs: JobRecord[], isRelay: (phone: string) => boolean): JobRecord[][] {
  let people: { keys: Set<string>; jobs: JobRecord[] }[] = [];
  for (const job of jobs) {
    const { client } = job;
    if (!client) continue;
    const name = fullName(client.name);
    const own = phonesOf(client).map((p) => p.phone).filter((p) => !isRelay(p));
    const keys = [`id ${client.id}`, ...own.map((p) => `phone ${p}`), ...(name ? [`name ${name}`] : [])];
    // A card may join people who looked different until now.
    const same = people.filter((p) => keys.some((k) => p.keys.has(k)));
    people = people.filter((p) => !same.includes(p));
    people.push({ keys: new Set([...same.flatMap((p) => [...p.keys]), ...keys]), jobs: [...same.flatMap((p) => p.jobs), job] });
  }
  return people.map((p) => p.jobs);
}

/** The closed first job of a new client. Jobs for $0 count only while there is nothing else. */
function firstJob(jobs: JobRecord[]): JobRecord | undefined {
  const paid = jobs.filter((j) => j.total > 0);
  const [first] = (paid.length ? paid : jobs.filter((j) => isClosed(j) && dayOf(j) >= START))
    .sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || Number(isClosed(b)) - Number(isClosed(a)));
  return first && isClosed(first) && dayOf(first) >= START ? first : undefined;
}

const GENERIC = /^(?:(?:general|handyman|handy|man|labou?r|visits?|work|jobs?|services?|hourly|tasks?|help|misc|miscellaneous|other|appointment|estimate|consultation|call)(?:\W+|$))+$/i;
const NOT_A_THING = /\b(?:handyman|labou?r|visits?)\b|^(?:an?|the|my|his|her|our|your|their)\b|[а-яё]/i;
const VERB = new RegExp(`^(?:${[
  'add', 'adjust', 'assemble', 'attach', 'build', 'change', 'check', 'clean', 'connect', 'cut', 'deliver', 'disassemble', 'dismantle', 'do', 'drill',
  'finish', 'fit', 'fix', 'hang', 'help', 'install', 'make', 'mount', 'move', 'need', 'paint', 'patch', 'put', 'rehang', 'reinstall', 'remount',
  'remove', 'repair', 'replace', 'seal', 'secure', 'set', 'swap', 'take', 'tighten', 'unclog', 'uninstall', 'unmount', 'want',
].join('|')})\\b`, 'i');
/** Words in -ing that are not verbs here. */
const THING = /^(?:awning|ceiling|dining|flooring|folding|king|lighting|living|molding|plumbing|railing|ring|shelving|siding|sliding|string|swing|wiring)\b/i;

const isName = (text: string, name: string) => wordsOf(text).join(' ') === wordsOf(name).join(' ') || isLike(text, name);

/** The title without the client's name and the like around dashes. In "2 - 4 shelves" the dash is no separator. */
function jobOf(title: string, name: string): string {
  const parts = title.trim().split(/(?:^|(?<!\d)\s)[—–-](?:\s|$)|(?<=\d)\s[—–-](?:$|\s(?!\d))/).map((p) => p.trim());
  if (parts.length === 1) return parts[0];
  return parts.find((p) => p && !GENERIC.test(p) && !/^[\d\s#.,:/]+$/.test(p) && !isName(p, name)) ?? '';
}

/** The title as it goes after "for the" in the message. Empty when it can't. */
export function workOf(title: string, name = ''): string {
  const text = title.replace(/[\s.,;:!]+$/, '');
  const [word = ''] = text.split(/\s/);
  const verb = VERB.test(text) || (/^[a-z]+ing\b/i.test(text) && !THING.test(text));
  if (!text || GENERIC.test(text) || NOT_A_THING.test(text) || verb || isName(text, name)) return '';
  // TV, IKEA and Wi-Fi stay as they are.
  return /[A-Z]/.test(word.slice(1)) ? text : text[0].toLowerCase() + text.slice(1);
}

const isComputerJob = (title: string) => {
  const text = title.replace(/\b(?:computer|laptop|printer|pc) (?:desk|table|chair|stand|cart)s?\b/gi, '');
  return COMPUTER_JOB.test(text) || /\b(?:pcs?|macbook|imac|wi-?fi|router)\b/i.test(text);
};

function entryFor(first: JobRecord, person: JobRecord[], cards: JobberClient[], jobs: JobRecord[], list: Contact[], isRelay: (phone: string) => boolean): Contact | null {
  const client = first.client!;
  const phones = cards.flatMap(phonesOf);
  const own = phones.filter((p) => !isRelay(p.phone));
  const phone = (own.find((p) => p.primary) ?? own[0])?.phone ?? '';
  const name = client.name.trim();
  const title = first.title ?? '';
  const job = jobOf(title, name).slice(0, MAX_JOB).trim();

  const day = dayOf(first);
  const isLikeMe = (other: string) => cards.some((c) => isLike(other, c.name));
  const listed = list.find((c) => isLikeMe(c.name));
  const earlier = jobs.find((j) => j.client && !person.includes(j) && (dayOf(j) < day || isOldUndated(j)) && isLikeMe(j.client.name));
  const reasons = [
    first.total <= 0 && 'В Jobber сумма 0. Проверьте, был ли визит.',
    first.total > 0 && person.some((j) => j.total <= 0 && dayOf(j) < day) && 'Раньше была работа с суммой 0. Проверьте, не повторный ли это клиент.',
    isOldUndated(first) && 'В Jobber нет даты визита. Проверьте, что работа была в этом году.',
    person.some((j) => j !== first && isOldUndated(j)) && 'В Jobber есть более ранняя работа без даты визита. Проверьте, не повторный ли это клиент.',
    !phone && (phones.length ? 'В Jobber нет номера клиента, только номер Thumbtack.' : 'В Jobber нет номера клиента.'),
    listed && `Похоже на запись в списке: ${named(listed.name)}. Проверьте, не один ли это человек.`,
    earlier && `В Jobber есть похожий клиент с более ранней работой: ${named(earlier.client!.name)}. Проверьте, не повторный ли это клиент.`,
    isComputerJob(title) && 'Работа по компьютерам, а текст от Handlyr.',
  ].filter((r) => typeof r === 'string');

  const parsed = parseFields({
    name, phone, chatUrl: '', job, date: day, message: defaultMessage(name, workOf(job, name)),
    note: reasons.join(' ').slice(0, MAX_NOTE), status: reasons.length ? 'check' : 'ready',
  });
  return 'error' in parsed ? null : { ...(parsed.fields as Omit<Contact, 'id' | 'sentAt'>), id: entryId(client), sentAt: '' };
}

/** The entries to add. `jobs` must be all jobs there are: with a part of them an old client looks new. */
export function newClients(jobs: JobRecord[], list: Contact[], relays: Set<string>): { added: Contact[]; refused: number } {
  const isRelay = (phone: string) => phone.startsWith('838') || relays.has(phone);
  const added: Contact[] = [];
  let refused = 0;
  for (const person of byPerson(jobs, isRelay)) {
    const first = firstJob(person);
    if (!first) continue;
    // The card of the first job goes first.
    const cards = [...new Map([first, ...person].map((j) => [j.client!.id, j.client!])).values()];
    const ids = new Set(cards.map(entryId));
    const phones = new Set(cards.flatMap(phonesOf).map((p) => p.phone));
    const fullNames = new Set(cards.map((c) => fullName(c.name)).filter(Boolean));
    if (list.some((c) => ids.has(c.id) || phones.has(normalizePhone(c.phone)) || fullNames.has(fullName(c.name)))) continue;
    const entry = entryFor(first, person, cards, jobs, [...added, ...list], isRelay);
    if (entry) added.push(entry);
    else refused++;
  }
  return { added, refused };
}

/** How the checks go. Times are ISO. */
export interface Check {
  /** The last successful one. */
  checkedAt?: string;
  /** How many closed jobs it read. Zero means Jobber names them some other way now. */
  closed?: number;
  /** How many it added. */
  added?: number;
  /** The last one that added anybody. */
  last?: { at: string; added: number };
  /** Why the newest check failed, in the owner's words. */
  error?: string;
}

function when(at: string, now: number): string {
  const [day, time] = nyLocal(Date.parse(at)).split('T');
  const noon = Date.parse(`${nyDate(now)}T12:00:00Z`);
  const name = day === nyDate(now) ? 'сегодня' : day === nyDate(noon - 24 * 3600_000) ? 'вчера'
    : new Date(`${day}T12:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  return `${name} в ${time}`;
}

/** The line on the page. Empty before the first check. */
export function checkText({ checkedAt, closed = 0, added = 0, last, error }: Check, now: number): string {
  if (error) return `Не удалось проверить Jobber: ${error}.${checkedAt ? ` Последняя проверка: ${when(checkedAt, now)}.` : ''}`;
  if (!checkedAt) return '';
  const before = added === 0 && last ? ` До этого добавлено ${last.added}: ${when(last.at, now)}.` : '';
  return `Из Jobber: проверено ${when(checkedAt, now)}, закрытых работ ${closed}, добавлено ${added}.${before}`;
}
