import 'server-only';
import { askJson } from './ai';
import { AiError } from './aiError';
import type { AiModel } from './aiModels';
import { systemPrompt } from './draftRules';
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
function describe(lead: Lead, photosAttached: number, wish: string, current: string): string {
  const all = [...lead.attachments, ...lead.messages.flatMap((m) => m.attachments)];
  const json = JSON.stringify({
    customer_first_name: lead.name === 'Без имени' ? '' : lead.name.split(/\s+/)[0],
    service: lead.category,
    request: lead.description,
    questionnaire: lead.details,
    preferred_times: lead.times,
    files_sent: all.length,
    photos_attached: photosAttached,
    conversation: lead.messages.map((m) => ({ from: m.from, sent_at: m.sentAt, text: m.text, files: m.attachments.length })),
  }, null, 1);
  return [
    `<lead>\n${json}\n</lead>`,
    current && `<current_draft>\n${current}\n</current_draft>`,
    wish && `<owner_wish>\n${wish}\n</owner_wish>`,
    current ? 'Rewrite the current draft.' : 'Write the next reply to this customer.',
  ].filter(Boolean).join('\n\n');
}

export async function draftReply(lead: Lead, rules: Rules, model: AiModel, wish = '', current = ''): Promise<Draft> {
  const photos = [...lead.attachments, ...lead.messages.flatMap((m) => m.attachments)].filter(isPhoto).slice(-MAX_PHOTOS);
  const content = (images: typeof photos) => [
    ...images.map((p) => ({ type: 'image' as const, url: p.url })),
    { type: 'text' as const, text: describe(lead, images.length, wish, current) },
  ];
  // Thumbtack's photo links may be private or expired. Then draft without them.
  const { reply, russian } = await askJson<Partial<Draft>>(model, {
    system: systemPrompt(rules), schema: SCHEMA, content: content(photos), lighter: photos.length ? content([]) : undefined,
  });
  if (typeof reply !== 'string' || !reply.trim() || typeof russian !== 'string') throw new AiError('ИИ не смог написать черновик. Попробуйте ещё раз');
  return { reply: reply.trim(), russian: russian.trim() };
}
