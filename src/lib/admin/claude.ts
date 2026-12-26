import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { AiError, type Part, type Question } from './aiError';

export const hasClaude = () => Boolean(process.env.ANTHROPIC_API_KEY);

const toClaude = (p: Part) => (p.type === 'text' ? p : { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: p.jpeg } });

/** Asks Claude for JSON that fits the schema. Returns its text. */
export async function askClaude(model: string, { system, schema, content, lighter }: Question): Promise<string> {
  if (!hasClaude()) throw new AiError('На сервере нет ключа Claude API');
  const client = new Anthropic({ timeout: 45_000, maxRetries: 1 });
  const ask = (parts: Part[]) => client.beta.messages.create({
    model,
    max_tokens: 16_000,
    // If a safety check declines the request by mistake, another Claude model answers it. Haiku has no such stand-in.
    ...(model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const }),
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content: parts.map(toClaude) }],
  });

  try {
    const res = await ask(content).catch((e) => {
      if (lighter && e instanceof Anthropic.BadRequestError) return ask(lighter);
      throw e;
    });
    if (res.stop_reason !== 'end_turn') throw new AiError('ИИ не смог ответить. Попробуйте ещё раз');
    return res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  } catch (e) {
    if (e instanceof AiError) throw e;
    // Only the kind of failure is logged: messages could quote the customer.
    console.error('Claude failed:', (e as Error).name, e instanceof Anthropic.APIError ? e.status : '');
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AiError('Claude не принял ключ API');
    if (e instanceof Anthropic.RateLimitError) throw new AiError('Слишком много запросов к Claude. Подождите минуту');
    if (e instanceof Anthropic.BadRequestError) throw new AiError('Claude отклонил запрос. Проверьте, что на счёте Claude API есть деньги');
    throw new AiError('ИИ не ответил. Попробуйте ещё раз');
  }
}
