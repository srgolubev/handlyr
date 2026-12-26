import 'server-only';
import { createHash } from 'node:crypto';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { jsonFile } from './jsonFile';
import { unreadChats, type Lead, type LeadEvent, type TtEnv } from './leads';
import { readLeads } from './leadStore';
import { deviceName, eventNotice, handoffNotice, type Notice } from './notices';

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
interface Device extends Subscription {
  name: string;
  /** The admin password it signed in with. Changing the password signs every device out, so it silences them too. */
  password: string;
}
interface Store {
  /** Made on first use. New ones would silence every device. */
  vapid?: { publicKey: string; privateKey: string };
  devices: Device[];
  /** Keys of the latest notifications. */
  told: string[];
}

const file = jsonFile<Store>('push.json', () => ({ devices: [], told: [] }));
const MAX_DEVICES = 20;
const MAX_TOLD = 500;
const DAY = 24 * 3600;

const password = () => createHash('sha256').update(process.env.ADMIN_PASSWORD_HASH || '').digest('hex').slice(0, 16);

const edit = <T>(change: (s: Store) => T) => file.locked(async () => {
  const store = await file.read();
  const result = change(store);
  await file.write(store);
  return result;
});

export function parseSubscription(v: unknown): Subscription | null {
  const { endpoint, keys } = (v ?? {}) as Partial<Subscription>;
  const key = (k: unknown, bytes: number): k is string => typeof k === 'string' && /^[\w-]+=*$/.test(k) && Buffer.from(k, 'base64url').length === bytes;
  if (typeof endpoint !== 'string' || endpoint.length > 2000 || !URL.canParse(endpoint) || new URL(endpoint).protocol !== 'https:') return null;
  if (!key(keys?.p256dh, 65) || !key(keys?.auth, 16)) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

export async function publicKey(): Promise<string> {
  return (await file.read()).vapid?.publicKey ?? edit((s) => (s.vapid ??= generateVAPIDKeys()).publicKey);
}

/** Whether this device gets notifications, and which others do. */
export async function pushState(endpoint: string): Promise<{ publicKey: string; on: boolean; others: string[] }> {
  const key = await publicKey();
  const devices = (await file.read()).devices.filter((d) => d.password === password());
  return { publicKey: key, on: devices.some((d) => d.endpoint === endpoint), others: devices.filter((d) => d.endpoint !== endpoint).map((d) => d.name) };
}

export const addDevice = (subscription: Subscription, agent: string): Promise<void> => edit((s) => {
  const rest = s.devices.filter((d) => d.endpoint !== subscription.endpoint);
  s.devices = [...rest, { ...subscription, name: deviceName(agent), password: password() }].slice(-MAX_DEVICES);
});

/** The device signed in again, perhaps with a new password. Does nothing for one that was switched off. */
export const renewDevice = (endpoint: string): Promise<void> => edit((s) => {
  s.devices.forEach((d) => { if (d.endpoint === endpoint) d.password = password(); });
});

export const removeDevice = (endpoint: string): Promise<void> => edit((s) => { s.devices = s.devices.filter((d) => d.endpoint !== endpoint); });
export const removeOthers = (endpoint: string): Promise<void> => edit((s) => { s.devices = s.devices.filter((d) => d.endpoint === endpoint); });

/** Sends to one device. False when it didn't arrive at the push service. */
async function push(device: Device, vapid: NonNullable<Store['vapid']>, notice: Omit<Notice, 'key'>, unread: number): Promise<boolean> {
  const { title, body, tag, url } = notice;
  for (let attempt = 1; ; attempt++) {
    try {
      await sendNotification(device, JSON.stringify({ title, body, tag, url, unread }), {
        vapidDetails: { subject: 'https://handlyr.org', ...vapid }, TTL: DAY, urgency: 'high', timeout: 10_000,
        // A phone that was off gets only the latest one for each chat.
        topic: createHash('sha256').update(tag).digest('base64url').slice(0, 32),
      });
      return true;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await removeDevice(device.endpoint);
        return false;
      }
      const passing = !status || status === 429 || status >= 500;
      if (!passing || attempt === 3) {
        console.error('Notification failed:', status ?? (e as Error).name);
        return false;
      }
      await new Promise((done) => setTimeout(done, attempt * 3000));
    }
  }
}

/** Never throws: a customer's message matters more than the sound about it. */
async function tell(notice: Notice | null): Promise<void> {
  if (!notice) return;
  try {
    const { devices, vapid, fresh } = await edit((s) => {
      const fresh = !s.told.includes(notice.key);
      if (fresh) s.told = [...s.told, notice.key].slice(-MAX_TOLD);
      return { devices: s.devices.filter((d) => d.password === password()), vapid: s.vapid, fresh };
    });
    if (!fresh || !vapid || !devices.length) return;
    const unread = unreadChats((await readLeads('production')).leads);
    await Promise.all(devices.map((d) => push(d, vapid, notice, unread)));
  } catch (e) {
    console.error('Notification failed:', (e as Error).name);
  }
}

export async function notifyEvent(env: TtEnv, event: LeadEvent): Promise<void> {
  if (env !== 'production' || (event.kind !== 'lead' && event.kind !== 'message')) return;
  const id = event.kind === 'lead' ? event.lead.id : event.leadId;
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  await tell(eventNotice(event, lead, Date.now()));
}

/** Safe to call after every change: it tells only about a chat the AI has left to the owner. */
export const notifyHandoff = (lead: Lead): Promise<void> => tell(handoffNotice(lead));

export async function sendTest(endpoint: string): Promise<boolean> {
  const { devices, vapid } = await file.read();
  const device = devices.find((d) => d.endpoint === endpoint);
  if (!device || !vapid) return false;
  const unread = unreadChats((await readLeads('production')).leads);
  return push(device, vapid, { title: 'Уведомления работают', body: 'Так придёт сообщение от клиента.', tag: 'test', url: '/admin/leads' }, unread);
}
