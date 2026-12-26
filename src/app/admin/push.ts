import { call } from './api';

// Notifications on this device.

export interface PushState {
  publicKey: string;
  on: boolean;
  /** Names of the other devices that get them. */
  others: string[];
}
const API = '/api/admin/push';
const SCOPE = '/admin/';
/** Remembers that the owner switched them on here, in case the browser drops the subscription. */
const WANTED = 'admin-push';

const ask = (action: string, body: object = {}) => call<PushState>(API, 'POST', { action, ...body });

/** An iPhone gives notifications only to an app on the home screen. */
export function support(): 'yes' | 'install' | 'no' {
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'yes';
  const apple = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return apple ? 'install' : 'no';
}

/** A phone that can't reach its notification service may never answer. */
const inTime = <T>(work: Promise<T>, ms = 20_000): Promise<T> => Promise.race([
  work,
  new Promise<never>((_, no) => setTimeout(() => no(new Error('Телефон или браузер не ответил. Проверьте интернет и попробуйте ещё раз.')), ms)),
]);

async function current(): Promise<PushSubscription | null> {
  if (support() !== 'yes') return null;
  const registration = await navigator.serviceWorker.getRegistration(SCOPE);
  return registration ? inTime(registration.pushManager.getSubscription(), 5000) : null;
}

async function subscribe(publicKey: string): Promise<PushState> {
  const registration = await navigator.serviceWorker.register('/admin/sw.js', { scope: SCOPE, updateViaCache: 'none' });
  // Subscribing needs a running worker.
  if (!registration.active) {
    const worker = registration.installing ?? registration.waiting;
    await inTime(new Promise<void>((done) => {
      if (!worker || worker.state === 'activated') return done();
      worker.addEventListener('statechange', () => { if (worker.state === 'activated') done(); });
    }));
  }
  const subscription = await inTime(registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }));
  const state = await ask('add', { subscription: subscription.toJSON() });
  localStorage.setItem(WANTED, '1');
  return state;
}

export const loadState = async (): Promise<PushState> => ask('state', { endpoint: (await current())?.endpoint ?? '' });

/** Must be called straight from a tap: browsers refuse the question otherwise. */
export async function turnOn(publicKey: string): Promise<PushState> {
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') throw new Error('Вы не разрешили уведомления.');
  return subscribe(publicKey);
}

export async function turnOff(): Promise<PushState | null> {
  localStorage.removeItem(WANTED);
  const subscription = await current();
  if (!subscription) return null;
  const state = await ask('remove', { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
  return state;
}

export const sendTest = async () => ask('test', { endpoint: (await current())?.endpoint ?? '' });
export const turnOffOthers = async () => ask('removeOthers', { endpoint: (await current())?.endpoint ?? '' });

/** Keeps a device that has them on from quietly losing them. */
export async function renew(): Promise<void> {
  if (support() !== 'yes' || Notification.permission !== 'granted' || !localStorage.getItem(WANTED)) return;
  const subscription = await current();
  if (!subscription) {
    await subscribe((await ask('state')).publicKey);
    return;
  }
  const { on } = await ask('renew', { endpoint: subscription.endpoint });
  // Switched off from another device.
  if (!on) await turnOff();
}

/** The chat is open, so its notification has done its job. */
export async function closeNotices(leadId: string): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration(SCOPE);
  (await registration?.getNotifications?.({ tag: leadId }))?.forEach((n) => n.close());
}

export const UNREAD_EVENT = 'admin-unread';

/** The number on the app's icon and in its menu. */
export function showUnread(count: number): void {
  window.dispatchEvent(new CustomEvent<number>(UNREAD_EVENT, { detail: count }));
  const change = count ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.();
  change?.catch(() => {}); // Not allowed without notifications.
}
