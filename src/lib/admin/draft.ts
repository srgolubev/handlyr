import 'server-only';
import { askJson } from './ai';
import { AiError, type Part } from './aiError';
import type { AiModel } from './aiModels';
import { autoPrompt, systemPrompt } from './draftRules';
import type { Lead } from './leads';
import type { Rules } from './rules';

export interface Draft {
  reply: string;
  russian: string;
}

const SCHEMA = {
  type: 'object',
  properties: { reply: { type: 'string' }, russian: { type: 'string' } },
  required: ['reply', 'russian'],
  additionalProperties: false,
};
const MAX_PHOTOS = 4;
const IMAGE = /\.(jpe?g|png|webp|gif)$/i;

const isPhoto = (a: { name: string; url: string }) => IMAGE.test(a.name) || IMAGE.test(new URL(a.url).pathname);

/** What the AI sees. The phone and address stay here: a reply doesn't need them. */
function describe(lead: Lead, photosAttached: number): string {
  const all = [...lead.attachments, ...lead.messages.flatMap((m) => m.attachments)];
  return `<lead>\n${JSON.stringify({
    customer_first_name: lead.name === 'Без имени' ? '' : lead.name.split(/\s+/)[0],
    service: lead.category,
    request: lead.description,
    questionnaire: lead.details,
    preferred_times: lead.times,
    files_sent: all.length,
    photos_attached: photosAttached,
    conversation: lead.messages.map((m) => ({ from: m.from, sent_at: m.sentAt, text: m.text, files: m.attachments.length })),
  }, null, 1)}\n</lead>`;
}

/** The lead with its photos, and the same without them: Thumbtack's photo links may be private or expired. */
function ask(lead: Lead, task: string): { content: Part[]; lighter?: Part[] } {
  const photos = [...lead.attachments, ...lead.messages.flatMap((m) => m.attachments)].filter(isPhoto).slice(-MAX_PHOTOS);
  const content = (images: typeof photos): Part[] => [
    ...images.map((p) => ({ type: 'image' as const, url: p.url })),
    { type: 'text', text: `${describe(lead, images.length)}\n\n${task}` },
  ];
  return { content: content(photos), lighter: photos.length ? content([]) : undefined };
}

export async function draftReply(lead: Lead, rules: Rules, model: AiModel, wish = '', current = ''): Promise<Draft> {
  const task = [
    current && `<current_draft>\n${current}\n</current_draft>`,
    wish && `<owner_wish>\n${wish}\n</owner_wish>`,
    current ? 'Rewrite the current draft.' : 'Write the next reply to this customer.',
  ].filter(Boolean).join('\n\n');
  const { reply, russian } = await askJson<Partial<Draft>>(model, { system: systemPrompt(rules), schema: SCHEMA, ...ask(lead, task) });
  if (typeof reply !== 'string' || !reply.trim() || typeof russian !== 'string') throw new AiError('ИИ не смог написать черновик. Попробуйте ещё раз');
  return { reply: reply.trim(), russian: russian.trim() };
}

/** What to do without the owner. An empty `reply` means keep silent. */
export interface Decision extends Draft {
  finished: boolean;
  reason: string;
}

const DECISION = {
  type: 'object',
  properties: {
    send: { type: 'boolean' }, finished: { type: 'boolean' }, reason: { type: 'string' }, reply: { type: 'string' }, russian: { type: 'string' },
  },
  required: ['send', 'finished', 'reason', 'reply', 'russian'],
  additionalProperties: false,
};

const TASKS = {
  reply: 'Answer this customer.',
  followup: 'The customer has not answered your last message for a while. Write one short friendly reminder of 1-2 sentences that makes it easy to answer. Don\'t repeat your last message, don\'t press, don\'t offer discounts. Keep silent if the customer said they would write later, or if the next step is the owner\'s.',
};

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

/** Decides on a message nobody will check before it's sent. */
export async function decide(lead: Lead, rules: Rules, model: AiModel, kind: keyof typeof TASKS): Promise<Decision> {
  const now = new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'full', timeStyle: 'short' });
  const got = await askJson<Partial<Decision> & { send?: boolean }>(model, {
    system: autoPrompt(rules), schema: DECISION, ...ask(lead, `It is ${now} in New York. ${TASKS[kind]}`),
  });
  const reason = typeof got.reason === 'string' ? got.reason.trim().slice(0, 300) : '';
  const silent = (why: string): Decision => ({ reply: '', russian: '', finished: true, reason: why });
  const reply = typeof got.reply === 'string' ? got.reply.trim() : '';
  if (got.send !== true || !reply) return silent(reason || 'ИИ решил не отвечать.');
  const wrong = flaw(reply, lead, rules);
  return wrong ? silent(wrong) : { reply, russian: (got.russian ?? '').trim(), finished: got.finished === true, reason };
}
