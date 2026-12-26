/** Which AI does which work. Shared by the server and the settings page. */
export const AI_USES = ['replies', 'translations'] as const;
export type AiUse = (typeof AI_USES)[number];

export interface AiModel {
  provider: 'claude' | 'chatgpt';
  model: string;
}
export type AiChoice = Record<AiUse, AiModel>;

/** Dollars are for a million tokens in and out, from Anthropic's price list. */
export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', price: '$4 / $20' },
  { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', price: '$2 / $10' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', price: '$0.10 / $0.50' },
] as const;

export const DEFAULT_MODEL: AiModel = { provider: 'claude', model: CLAUDE_MODELS[0].id };

export const sameModel = (a: AiModel, b: AiModel) => a.provider === b.provider && a.model === b.model;

export function parseModel(value: unknown): AiModel | null {
  const { provider, model } = (value ?? {}) as Partial<AiModel>;
  if (provider === 'claude') return CLAUDE_MODELS.some((m) => m.id === model) ? { provider, model: model! } : null;
  // ChatGPT's list depends on the plan, so only the shape is checked here.
  if (provider === 'chatgpt' && typeof model === 'string' && /^[\w.:-]{1,100}$/.test(model)) return { provider, model };
  return null;
}
