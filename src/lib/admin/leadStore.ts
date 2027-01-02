import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { jsonFile } from './jsonFile';
import {
  applyEvent, emptyLeadData, lastActivity, mergeMessages, ownerWrote, stopAuto, unarchive, type Lead, type LeadData, type LeadEvent, type LeadStatus, type Message, type Trial, type TtEnv,
} from './leads';

interface Access {
  /** For webhooks set up by hand in the Thumbtack account. */
  passwordHash: string;
  /** For webhooks this admin created through the API, one password each. */
  api?: { businessId: string; hash: string }[];
}
const noAccess = (): Access => ({ passwordHash: '' });

const dataFiles = {
  production: jsonFile<LeadData>('thumbtack.json', emptyLeadData),
  staging: jsonFile<LeadData>('thumbtack-staging.json', emptyLeadData),
};
const accessFiles = {
  production: jsonFile<Access>('thumbtack-webhook.json', noAccess),
  staging: jsonFile<Access>('thumbtack-webhook-staging.json', noAccess),
};

export const WEBHOOK_USER = 'handlyr';
export const readLeads = (env: TtEnv) => dataFiles[env].read();

export function saveEvent(env: TtEnv, event: LeadEvent): Promise<void> {
  const data = dataFiles[env];
  return data.locked(async () => data.write(applyEvent(await data.read(), event, new Date().toISOString())));
}

const ARCHIVE_AFTER = 14 * 24 * 3600_000;

/**
 * Adds a lead loaded by hand. Unlike an event, it says nothing about whether webhooks work.
 * Leads that went quiet long ago are archived, so they don't bury the ones to answer.
 */
export function importLead(env: TtEnv, lead: Extract<LeadEvent, { kind: 'lead' }>['lead'], messages: Message[]): Promise<Lead> {
  const data = dataFiles[env];
  return data.locked(async () => {
    const all = await data.read();
    const isNew = !all.leads.some((l) => l.id === lead.id);
    const next = applyEvent(all, { kind: 'lead', lead }, all.lastEventAt);
    const saved = next.leads.find((l) => l.id === lead.id)!;
    saved.messages = mergeMessages(saved.messages, messages);
    if (isNew && Date.now() - Date.parse(lastActivity(saved)) > ARCHIVE_AFTER) {
      saved.status = 'archived';
      saved.answeredAt = new Date().toISOString();
    }
    await data.write(next);
    return saved;
  });
}

export function updateLead(env: TtEnv, id: string, change: {
  status?: LeadStatus; lostBy?: Lead['lostBy']; unsent?: boolean; answered?: true; /** Answered with a message, not only marked so. */ wrote?: true; messages?: Message[]; rules?: Lead['rules'];
}): Promise<Lead | null> {
  const data = dataFiles[env];
  return data.locked(async () => {
    const all = await data.read();
    const lead = all.leads.find((l) => l.id === id);
    if (!lead) return null;
    // Booking or closing a lead also means its last message is dealt with.
    const handled = change.answered || (change.status && change.status !== 'open');
    let next = unarchive({
      ...lead,
      // Answering an archived lead brings it back.
      ...(change.answered && lead.status === 'archived' && { status: 'open' as const }),
      messages: mergeMessages(lead.messages, change.messages ?? []),
      ...(change.status && { status: change.status, statusAt: new Date().toISOString(), lostBy: change.lostBy }),
      unsent: change.unsent ?? lead.unsent,
      rules: change.rules ?? lead.rules,
      answeredAt: handled ? new Date().toISOString() : lead.answeredAt,
      // The owner took over.
      ...(handled && { markedUnread: undefined, ...(!change.wrote && { auto: stopAuto(lead, change.answered ? 'Вы ответили сами.' : 'Вы сменили статус.').auto }) }),
    });
    if (change.wrote) next = ownerWrote(next);
    await data.write({ ...all, leads: all.leads.map((l) => (l === lead ? next : l)) });
    return next;
  });
}

/** Changes one lead. Null when it's gone. */
export function editLead(env: TtEnv, id: string, edit: (lead: Lead) => Lead): Promise<Lead | null> {
  const data = dataFiles[env];
  return data.locked(async () => {
    const all = await data.read();
    const lead = all.leads.find((l) => l.id === id);
    if (!lead) return null;
    const next = edit(lead);
    if (next !== lead) await data.write({ ...all, leads: all.leads.map((l) => (l === lead ? next : l)) });
    return next;
  });
}

/** Keeps translations by message id; `REQUEST` in translate.ts is the request itself. */
export const saveTranslations = (env: TtEnv, id: string, done: Record<string, string>, requestKey: string, details: Record<string, string> = {}) =>
  editLead(env, id, (lead) => ({
    ...lead,
    descriptionRu: done[requestKey] ?? lead.descriptionRu,
    ...(Object.keys(details).length > 0 && { detailsRu: { ...lead.detailsRu, ...details } }),
    messages: lead.messages.map((m) => (m.id in done ? { ...m, ru: done[m.id] } : m)),
  }));

export const saveTrial = (env: TtEnv, id: string, trial: Trial) => editLead(env, id, (lead) => ({ ...lead, trial }));

/** Ends automatic replies to every customer that matches. */
export function stopAutoFor(env: TtEnv, matches: (lead: Lead) => boolean, note: string): Promise<void> {
  const data = dataFiles[env];
  return data.locked(async () => {
    const all = await data.read();
    await data.write({ ...all, leads: all.leads.map((l) => (l.auto && matches(l) ? stopAuto(l, note) : l)) });
  });
}

export function deleteLead(env: TtEnv, id: string): Promise<void> {
  const data = dataFiles[env];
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

export const isConnected = async (env: TtEnv) => {
  const { passwordHash, api } = await accessFiles[env].read();
  return passwordHash !== '' || Boolean(api?.length);
};

const randomPassword = () => randomBytes(24).toString('base64url');

/** Makes a new password for webhooks set up by hand. It is shown once; only its hash is kept. */
export function newWebhookPassword(env: TtEnv): Promise<string> {
  const access = accessFiles[env];
  return access.locked(async () => {
    const password = randomPassword();
    await access.write({ ...(await access.read()), passwordHash: hash(password) });
    return password;
  });
}

/** Adds a password for a webhook made through the API. The other passwords keep working. */
export function addApiPassword(env: TtEnv, businessId: string): Promise<string> {
  const access = accessFiles[env];
  return access.locked(async () => {
    const password = randomPassword();
    const now = await access.read();
    await access.write({ ...now, api: [...(now.api ?? []), { businessId, hash: hash(password) }] });
    return password;
  });
}

export function dropApiPassword(env: TtEnv, password: string): Promise<void> {
  const access = accessFiles[env];
  return access.locked(async () => {
    const now = await access.read();
    await access.write({ ...now, api: (now.api ?? []).filter((a) => a.hash !== hash(password)) });
  });
}

export async function checkWebhookAuth(env: TtEnv, header: string | null): Promise<boolean> {
  const { passwordHash, api } = await accessFiles[env].read();
  const encoded = /^Basic ([A-Za-z0-9+/=]{1,400})$/i.exec(header || '')?.[1];
  if (!encoded) return false;
  const given = Buffer.from(encoded, 'base64').toString('utf8');
  const prefix = `${WEBHOOK_USER}:`;
  if (!given.startsWith(prefix)) return false;
  const givenHash = Buffer.from(hash(given.slice(prefix.length)));
  return [passwordHash, ...(api ?? []).map((a) => a.hash)]
    .some((h) => h !== '' && timingSafeEqual(givenHash, Buffer.from(h)));
}
