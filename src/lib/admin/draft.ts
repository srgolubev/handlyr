import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { HANDLYR_RULES } from './draftRules';
import type { Lead } from './leads';

export const canDraft = () => Boolean(process.env.ANTHROPIC_API_KEY);

export interface Draft {
  reply: string;
  russian: string;
}

/** The message is for the owner, in Russian. */
export class DraftError extends Error {}

const SCHEMA = {
  type: 'object',
  properties: { reply: { type: 'string' }, russian: { type: 'string' } },
  required: ['reply', 'russian'],
  additionalProperties: false,
};
const MAX_PHOTOS = 4;
const IMAGE = /\.(jpe?g|png|webp|gif)$/i;

const isPhoto = (a: { name: string; url: string }) => IMAGE.test(a.name) || IMAGE.test(new URL(a.url).pathname);

/** What Claude sees. The phone and address stay here: a reply doesn't need them. */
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
    wish && `<sergei_wish>\n${wish}\n</sergei_wish>`,
    current ? 'Rewrite the current draft.' : 'Write the next reply to this customer.',
  ].filter(Boolean).join('\n\n');
}

export async function draftReply(lead: Lead, wish: string, current: string): Promise<Draft> {
  const client = new Anthropic({ timeout: 45_000, maxRetries: 1 });
  const photos = [...lead.attachments, ...lead.messages.flatMap((m) => m.attachments)].filter(isPhoto).slice(-MAX_PHOTOS);

  const ask = (images: typeof photos) => client.beta.messages.create({
    model: 'claude-opus-5-6',
    max_tokens: 16_000,
    // If a safety check declines the request by mistake, another Claude model answers it.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system: HANDLYR_RULES,
    messages: [{
      role: 'user',
      content: [
        ...images.map((p) => ({ type: 'image' as const, source: { type: 'url' as const, url: p.url } })),
        { type: 'text' as const, text: describe(lead, images.length, wish, current) },
      ],
    }],
  });

  try {
    const res = await ask(photos).catch((e) => {
      // Thumbtack's photo links may be private or expired. Then draft without them.
      if (photos.length && e instanceof Anthropic.BadRequestError) return ask([]);
      throw e;
    });
    if (res.stop_reason !== 'end_turn') throw new DraftError('ИИ не смог написать черновик. Попробуйте ещё раз');
    const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    const { reply, russian } = JSON.parse(text) as Partial<Draft>;
    if (typeof reply !== 'string' || !reply.trim() || typeof russian !== 'string') throw new SyntaxError('empty draft');
    return { reply: reply.trim(), russian: russian.trim() };
  } catch (e) {
    if (e instanceof DraftError) throw e;
    // Only the kind of failure is logged: messages could quote the customer.
    console.error('Draft failed:', (e as Error).name, e instanceof Anthropic.APIError ? e.status : '');
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new DraftError('Claude не принял ключ API');
    if (e instanceof Anthropic.RateLimitError) throw new DraftError('Слишком много запросов к Claude. Подождите минуту');
    if (e instanceof Anthropic.BadRequestError) throw new DraftError('Claude отклонил запрос. Проверьте, что на счёте Claude API есть деньги');
    throw new DraftError('Черновик не получился. Попробуйте ещё раз');
  }
}
