/** The message is for the owner, in Russian. */
export class AiError extends Error {}

export type Part = { type: 'text'; text: string } | { type: 'image'; /** Base64. */ jpeg: string };

export interface Question {
  system: string;
  schema: Record<string, unknown>;
  content: Part[];
  /** The same question without photos, for when the AI doesn't take them. */
  lighter?: Part[];
}
