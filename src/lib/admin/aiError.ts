/** The message is for the owner, in Russian. */
export class AiError extends Error {}

export type Part = { type: 'text'; text: string } | { type: 'image'; url: string };

export interface Question {
  system: string;
  schema: Record<string, unknown>;
  content: Part[];
  /** The same question without photos, for when the AI can't open their links. */
  lighter?: Part[];
}
