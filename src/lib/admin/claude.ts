import 'server-only';
import Anthropic from '@anthropic-ai/sdk';

export const hasClaude = () => Boolean(process.env.ANTHROPIC_API_KEY);

/** The message is for the owner, in Russian. */
export class ClaudeError extends Error {}

type Content = Anthropic.Beta.BetaContentBlockParam[];

/**
 * Asks Claude for JSON that fits the schema. `lighter` is the same question without
 * photos, for when Claude can't open their links.
 */
export async function askJson<T>(system: string, schema: Record<string, unknown>, content: Content, lighter?: Content): Promise<T> {
  const client = new Anthropic({ timeout: 45_000, maxRetries: 1 });
  const ask = (parts: Content) => client.beta.messages.create({
    model: 'claude-opus-5-6',
    max_tokens: 16_000,
    // If a safety check declines the request by mistake, another Claude model answers it.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content: parts }],
  });

  try {
    const res = await ask(content).catch((e) => {
      if (lighter && e instanceof Anthropic.BadRequestError) return ask(lighter);
      throw e;
    });
    if (res.stop_reason !== 'end_turn') throw new ClaudeError('ИИ не смог ответить. Попробуйте ещё раз');
    return JSON.parse(res.content.map((b) => (b.type === 'text' ? b.text : '')).join('')) as T;
  } catch (e) {
    if (e instanceof ClaudeError) throw e;
    // Only the kind of failure is logged: messages could quote the customer.
    console.error('Claude failed:', (e as Error).name, e instanceof Anthropic.APIError ? e.status : '');
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new ClaudeError('Claude не принял ключ API');
    if (e instanceof Anthropic.RateLimitError) throw new ClaudeError('Слишком много запросов к Claude. Подождите минуту');
    if (e instanceof Anthropic.BadRequestError) throw new ClaudeError('Claude отклонил запрос. Проверьте, что на счёте Claude API есть деньги');
    throw new ClaudeError('ИИ не ответил. Попробуйте ещё раз');
  }
}
