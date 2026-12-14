import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { jsonFile } from './jsonFile';
import { applyEvent, emptyLeadData, type Lead, type LeadData, type LeadEvent, type LeadStatus } from './leads';

const data = jsonFile<LeadData>('thumbtack.json', emptyLeadData);
const access = jsonFile<{ passwordHash: string }>('thumbtack-webhook.json', () => ({ passwordHash: '' }));

export const WEBHOOK_USER = 'handlyr';
export const readLeads = data.read;

export function saveEvent(event: LeadEvent): Promise<void> {
  return data.locked(async () => data.write(applyEvent(await data.read(), event, new Date().toISOString())));
}

export function updateLead(id: string, change: { status?: LeadStatus; answered?: true }): Promise<Lead | null> {
  return data.locked(async () => {
    const all = await data.read();
    const lead = all.leads.find((l) => l.id === id);
    if (!lead) return null;
    // Booking or closing a lead also means its last message is dealt with.
    const handled = change.answered || (change.status && change.status !== 'open');
    const next: Lead = {
      ...lead,
      status: change.status ?? lead.status,
      answeredAt: handled ? new Date().toISOString() : lead.answeredAt,
    };
    await data.write({ ...all, leads: all.leads.map((l) => (l === lead ? next : l)) });
    return next;
  });
}

export function deleteLead(id: string): Promise<void> {
  return data.locked(async () => {
    const all = await data.read();
    await data.write({
      ...all,
      leads: all.leads.filter((l) => l.id !== id),
      reviews: all.reviews.filter((r) => r.leadId !== id),
    });
  });
}

// The password is random and long, so a fast hash is enough.
const hash = (password: string) => createHash('sha256').update(password).digest('hex');

export const isConnected = async () => (await access.read()).passwordHash !== '';

/** Makes a new webhook password. It is shown once; only its hash is kept. */
export function newWebhookPassword(): Promise<string> {
  return access.locked(async () => {
    const password = randomBytes(24).toString('base64url');
    await access.write({ passwordHash: hash(password) });
    return password;
  });
}

export async function checkWebhookAuth(header: string | null): Promise<boolean> {
  const { passwordHash } = await access.read();
  const encoded = /^Basic ([A-Za-z0-9+/=]{1,400})$/i.exec(header || '')?.[1];
  if (!passwordHash || !encoded) return false;
  const given = Buffer.from(encoded, 'base64').toString('utf8');
  const prefix = `${WEBHOOK_USER}:`;
  if (!given.startsWith(prefix)) return false;
  return timingSafeEqual(Buffer.from(hash(given.slice(prefix.length))), Buffer.from(passwordHash));
}
