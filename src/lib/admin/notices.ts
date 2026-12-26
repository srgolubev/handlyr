// What the notifications say.

import { isAutoSent, knownUntil, unreadCount, type Lead, type LeadEvent } from './leads';

export interface Notice {
  /** The same event never makes a second notification. */
  key: string;
  title: string;
  body: string;
  /** A newer notification with the same tag replaces the older one. */
  tag: string;
  url: string;
}

const MAX_BODY = 180;
/** Thumbtack repeats events it couldn't deliver. Old news isn't worth a sound. */
const LATEST = 24 * 3600_000;

const cut = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  const chars = [...line];
  return chars.length > MAX_BODY ? `${chars.slice(0, MAX_BODY - 1).join('').trimEnd()}…` : line;
};
const about = (l: Lead, key: string, body: string): Notice => ({
  key, title: l.name, body: cut(body), tag: l.id, url: `/admin/leads?lead=${encodeURIComponent(l.id)}`,
});

/** `lead` is the chat with the event already in it. Null when there is nothing to tell. */
export function eventNotice(event: LeadEvent, lead: Lead | undefined, now: number): Notice | null {
  if (!lead || !unreadCount(lead)) return null;
  if (event.kind === 'lead') {
    if (now - Date.parse(event.lead.createdAt) > LATEST) return null;
    return about(lead, `lead:${lead.id}`, `Новая заявка${lead.category && `: ${lead.category}`}. ${lead.description}`);
  }
  if (event.kind !== 'message' || event.message.from !== 'customer') return null;
  const { id, text, sentAt } = event.message;
  if (sentAt <= knownUntil(lead) || now - Date.parse(sentAt) > LATEST) return null;
  // The request itself also comes as a message.
  if (text && text === lead.description && !lead.messages.some((m) => isAutoSent(lead, m))) return null;
  return about(lead, `message:${id}`, text || 'Файл или фото');
}

/** The AI left the chat to the owner. */
export function handoffNotice(lead: Lead): Notice | null {
  const at = lead.auto?.handoffAt;
  if (!at || at <= knownUntil(lead)) return null;
  return about(lead, `handoff:${lead.id}:${at}`, `Нужен ваш ответ. ${lead.auto?.log.at(-1)?.note ?? ''}`);
}

/** "iPhone" or "Mac, Chrome", so the owner knows which device it is. */
export function deviceName(agent: string): string {
  const device = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android'
    : /Macintosh/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : 'Другое устройство';
  if (device === 'iPhone' || device === 'iPad') return device;
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : '';
  return [device, browser].filter(Boolean).join(', ');
}
