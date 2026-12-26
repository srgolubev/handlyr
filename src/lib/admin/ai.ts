import 'server-only';
import { AiError, type Question } from './aiError';
import { AI_USES, DEFAULT_MODEL, type AiChoice, type AiModel, type AiUse } from './aiModels';
import { askChatgpt } from './chatgpt';
import { askClaude, hasClaude } from './claude';
import { jsonFile } from './jsonFile';

const file = jsonFile<Partial<AiChoice>>('ai-settings.json', () => ({}));

const withDefaults = (saved: Partial<AiChoice>): AiChoice => ({
  replies: saved.replies ?? DEFAULT_MODEL,
  translations: saved.translations ?? DEFAULT_MODEL,
});

export const readChoice = async (): Promise<AiChoice> => withDefaults(await file.read());

export function saveChoice(use: AiUse, model: AiModel): Promise<AiChoice> {
  return file.locked(async () => {
    const next = { ...withDefaults(await file.read()), [use]: model };
    await file.write(next);
    return next;
  });
}

/** After ChatGPT is disconnected, everything that used it goes back to Claude. */
export function leaveChatgpt(): Promise<AiChoice> {
  return file.locked(async () => {
    const next = withDefaults(await file.read());
    for (const use of AI_USES) if (next[use].provider === 'chatgpt') next[use] = DEFAULT_MODEL;
    await file.write(next);
    return next;
  });
}

/**
 * For work without the owner at the screen: always Claude. OpenAI doesn't say that
 * a ChatGPT plan may be used that way.
 */
export async function unattendedModel(): Promise<AiModel> {
  const { replies } = await readChoice();
  return replies.provider === 'claude' ? replies : DEFAULT_MODEL;
}

/** ChatGPT counts even when its sign-in has ended: then asking it explains what to do. */
export const canAsk = (model: AiModel) => model.provider === 'chatgpt' || hasClaude();

/** Asks the chosen model only. Another one never steps in silently: it could cost money. */
export async function askJson<T>({ provider, model }: AiModel, question: Question): Promise<T> {
  const text = await (provider === 'claude' ? askClaude : askChatgpt)(model, question);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new AiError('ИИ ответил непонятно. Попробуйте ещё раз');
  }
}
