// Finds chats by anything written in them.
import type { Lead } from './leads';

/** Same length as the text, so a place found here is the same place there. */
const plain = (text: string) => text.toLowerCase().replaceAll('ё', 'е');

const BEFORE = 24;
const LONGEST = 140;

/** The piece of the text around the match. */
function snippet(text: string, at: number): string {
  let from = Math.max(0, at - BEFORE);
  // Starts at a word, not in the middle of one.
  if (from > 0) from = Math.min(at, text.indexOf(' ', from) + 1 || at);
  return `${from > 0 ? '…' : ''}${text.slice(from, from + LONGEST).replace(/\s+/g, ' ').trim()}`;
}

/** Null when nothing matches. `snippet` is set when the match is inside the conversation or the request. */
export function findInLead(l: Lead, query: string): { snippet?: string } | null {
  const q = plain(query.trim());
  if (!q) return null;
  const digits = q.replace(/\D/g, '');
  if (plain(`${l.name} ${l.category} ${l.address}`).includes(q)) return {};
  // Only for something that looks like a phone number: "2 shelves" isn't one.
  if (digits.length > 2 && /^[\d\s()+.-]+$/.test(q) && l.phone.replace(/\D/g, '').includes(digits)) return {};
  // Newest first: that is what the owner remembers.
  const texts = [
    ...l.messages.flatMap((m) => [m.ru, m.text]).reverse(),
    l.description, l.descriptionRu,
    ...l.details.flatMap((d) => [d.answer, l.detailsRu?.[d.answer]]),
  ];
  for (const text of texts) {
    const at = text ? plain(text).indexOf(q) : -1;
    if (at >= 0) return { snippet: snippet(text!, at) };
  }
  return null;
}
