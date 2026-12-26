import 'server-only';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { refuse, isSignedIn } from './auth';
import { jsonFile } from './jsonFile';
import { parseEvent, parseMessage, thumbtackStatus, type Lead, type Message, type TtEnv } from './leads';
import { UPSTREAM_FAILED } from './upstream';

// Thumbtack Partner API: https://developers.thumbtack.com/docs
// Staging is Thumbtack's sandbox. Its keys, tokens and leads never mix with the real ones.

const SITE = 'https://handlyr.org';
// Local tests only: a fake Thumbtack. Ignored in a production build.
const MOCK = process.env.NODE_ENV === 'development' ? process.env.THUMBTACK_MOCK_URL : undefined;

const CONFIG = {
  production: {
    auth: MOCK ?? 'https://auth.thumbtack.com',
    api: MOCK ?? 'https://api.thumbtack.com',
    clientId: process.env.THUMBTACK_CLIENT_ID,
    secret: process.env.THUMBTACK_CLIENT_SECRET,
    path: '/api/thumbtack',
  },
  staging: {
    auth: MOCK ?? 'https://staging-auth.thumbtack.com',
    api: MOCK ?? 'https://staging-api.thumbtack.com',
    clientId: process.env.THUMBTACK_STAGING_CLIENT_ID,
    secret: process.env.THUMBTACK_STAGING_CLIENT_SECRET,
    path: '/api/thumbtack/staging',
  },
} as const;

const SCOPES = [
  'offline_access',
  'supply::businesses.list',
  'supply::negotiations.read',
  'supply::negotiations.write',
  'supply::messages.read',
  'supply::messages.write',
  'supply::webhooks.read',
  'supply::webhooks.write',
  'supply::businesses/associate-phone-numbers.read',
  'supply::businesses/associate-phone-numbers.write',
];

interface Tokens {
  access: string;
  refresh: string;
  /** Milliseconds. */
  expiresAt: number;
}
const noTokens = (): Tokens => ({ access: '', refresh: '', expiresAt: 0 });
const files = {
  production: jsonFile<Tokens>('thumbtack-tokens.json', noTokens),
  staging: jsonFile<Tokens>('thumbtack-tokens-staging.json', noTokens),
};

export const hasKeys = (env: TtEnv) => Boolean(CONFIG[env].clientId && CONFIG[env].secret);
export const isAuthorized = async (env: TtEnv) => hasKeys(env) && (await files[env].read()).refresh !== '';
export const webhookUrl = (env: TtEnv) => `${SITE}${CONFIG[env].path}/webhook`;
const redirectUri = (env: TtEnv) => `${SITE}${CONFIG[env].path}/callback`;
const adminUrl = (env: TtEnv, result: string) => `/admin/leads?${env === 'staging' ? 'env=staging&' : ''}api=${result}`;

/**
 * The message is for the owner, in Russian. `status` is Thumbtack's answer, 0 when there was none.
 * `unknown` means a message to the customer may have been delivered.
 */
export class ThumbtackError extends Error {
  constructor(message: string, readonly status = 0, readonly unknown = false) {
    super(message);
  }
}

// --- Sign-in (OAuth 2.0 authorization code) ---

const STATE_COOKIE = 'handlyr_tt_state';

const go = (location: string) =>
  new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

export async function startConnect(env: TtEnv): Promise<Response> {
  if (!hasKeys(env)) return go(adminUrl(env, 'nokeys'));
  const state = randomBytes(24).toString('base64url');
  (await cookies()).set(STATE_COOKIE, `${env}.${state}`, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/thumbtack', maxAge: 900,
  });
  const query = new URLSearchParams({
    response_type: 'code', client_id: CONFIG[env].clientId!, redirect_uri: redirectUri(env),
    scope: SCOPES.join(' '), audience: 'urn:partner-api', state,
  });
  return go(`${CONFIG[env].auth}/oauth2/auth?${query}`);
}

export async function finishConnect(req: Request, env: TtEnv): Promise<Response> {
  if (!(await isSignedIn())) return go(adminUrl(env, 'signin'));
  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value;
  jar.delete({ name: STATE_COOKIE, path: '/api/thumbtack' });
  const query = new URL(req.url).searchParams;
  // The state ties this answer to the button pressed in this browser.
  if (!expected || expected !== `${env}.${query.get('state')}`) return go(adminUrl(env, 'state'));
  const code = query.get('code');
  if (!code) {
    console.error('Thumbtack sign-in refused:', query.get('error'), query.get('error_description')?.slice(0, 300));
    return go(adminUrl(env, query.get('error') === 'access_denied' ? 'denied' : 'failed'));
  }
  try {
    const tokens = await requestTokens(env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri(env) });
    if (!tokens.refresh) throw new ThumbtackError('Thumbtack не дал постоянный доступ');
    await files[env].locked(() => files[env].write(tokens));
    return go(adminUrl(env, 'ok'));
  } catch (e) {
    console.error('Thumbtack sign-in failed:', (e as Error).message);
    return go(adminUrl(env, 'failed'));
  }
}

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new ThumbtackError('Thumbtack не отвечает. Попробуйте ещё раз');
  }
}

async function requestTokens(env: TtEnv, form: Record<string, string>): Promise<Tokens> {
  const { auth, clientId, secret } = CONFIG[env];
  const basic = Buffer.from(`${encodeURIComponent(clientId!)}:${encodeURIComponent(secret!)}`).toString('base64');
  const res = await send(`${auth}/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' },
    body: new URLSearchParams(form),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.access_token !== 'string') {
    throw new ThumbtackError(`Thumbtack не выдал доступ (${String(body.error ?? res.status).slice(0, 60)})`, res.status);
  }
  return {
    access: body.access_token,
    refresh: typeof body.refresh_token === 'string' ? body.refresh_token : '',
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
  };
}

/** A refresh token works once, so refreshing is serialized. `stale` is a token Thumbtack just refused. */
function accessToken(env: TtEnv, stale = ''): Promise<string> {
  const file = files[env];
  return file.locked(async () => {
    const now = await file.read();
    if (!hasKeys(env) || !now.refresh) throw new ThumbtackError('Сначала войдите в Thumbtack');
    if (now.access !== stale && now.expiresAt - Date.now() > 60_000) return now.access;
    try {
      const next = await requestTokens(env, { grant_type: 'refresh_token', refresh_token: now.refresh });
      await file.write({ ...next, refresh: next.refresh || now.refresh });
      return next.access;
    } catch (e) {
      // 400 is invalid_grant: access was revoked or has expired. 401 means wrong keys, tokens may still be good.
      if (e instanceof ThumbtackError && e.status === 400) {
        await file.write(noTokens());
        throw new ThumbtackError('Доступ к Thumbtack закончился. Войдите в Thumbtack заново');
      }
      throw e;
    }
  });
}

// --- API calls ---

type Json = Record<string, unknown>;

async function api(env: TtEnv, method: string, path: string, body?: unknown): Promise<Json> {
  const request = (token: string) => send(`${CONFIG[env].api}/api/v4${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`, Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const token = await accessToken(env);
  let res = await request(token);
  if (res.status === 401) res = await request(await accessToken(env, token));
  if (res.ok) return res.json().catch(() => ({}));

  const problem = await res.json().catch(() => ({}));
  console.error(`Thumbtack API ${method} ${path.replace(/\d{6,}/g, '…')}: ${res.status} ${String(problem.title ?? '').slice(0, 100)}`);
  throw new ThumbtackError(
    // The token is fresh here, so it lacks a permission added after the last sign-in.
    res.status === 401 ? 'У входа в Thumbtack нет на это права. Нажмите внизу страницы «Войти заново»'
      : res.status === 403 || res.status === 404 ? 'Thumbtack не нашёл эту запись или не дал к ней доступ'
        : res.status === 429 ? 'Слишком много запросов к Thumbtack. Подождите минуту'
          : `Thumbtack вернул ошибку ${res.status}`,
    res.status,
  );
}

/** Reads a list to the end, 20 items at a time, up to 200. */
async function list(env: TtEnv, path: string): Promise<Json[]> {
  const root = `${CONFIG[env].api}/api/v4`;
  const items: Json[] = [];
  let next = `${path}?limit=20`;
  for (let page = 0; page < 10; page++) {
    const { data, pagination } = await api(env, 'GET', next);
    if (Array.isArray(data)) items.push(...data);
    const link = (pagination as Json | undefined)?.next;
    // Follow links only within the API: the request carries our token.
    if (typeof link !== 'string' || !link.startsWith(`${root}/`)) break;
    next = link.slice(root.length);
  }
  return items;
}

const seg = encodeURIComponent;
const now = () => new Date().toISOString();

/** Loads one lead by its number, in the same form a webhook brings it. */
export async function fetchLead(env: TtEnv, leadId: string) {
  let raw: Json;
  try {
    raw = await api(env, 'GET', `/negotiations/${seg(leadId)}`);
  } catch (e) {
    if (e instanceof ThumbtackError && e.status === 403) {
      throw new ThumbtackError('Thumbtack не дал доступ к заявке. Нажмите внизу страницы «Войти заново» и повторите', 403);
    }
    throw e;
  }
  const event = parseEvent(raw, now());
  if (event?.kind !== 'lead') throw new ThumbtackError('Thumbtack прислал заявку в незнакомом виде');
  return event.lead;
}

export async function fetchMessages(env: TtEnv, leadId: string): Promise<Message[]> {
  const raw = await list(env, `/negotiations/${seg(leadId)}/messages`);
  return raw.map((m) => parseMessage(m, now())).filter((m) => m !== null);
}

/** Sends a message to the customer. Never repeated on a timeout: it may have been delivered. */
export async function sendMessage(env: TtEnv, leadId: string, text: string): Promise<Message | null> {
  // The place for offered times, left unfilled in a draft.
  if (text.includes('{times}')) throw new ThumbtackError('В тексте осталась пометка {times}. Впишите время или удалите её.');
  await accessToken(env); // Fail here, before anything is sent, when access is gone.
  try {
    return parseMessage(await api(env, 'POST', `/negotiations/${seg(leadId)}/messages`, { text }), now());
  } catch (e) {
    if (e instanceof ThumbtackError && (e.status === 0 || e.status >= 500)) {
      throw new ThumbtackError('Неизвестно, дошло ли сообщение. Проверьте переписку, прежде чем отправлять ещё раз', e.status, true);
    }
    throw e;
  }
}

/** Tells Thumbtack where the job stands. */
export async function sendStatus(env: TtEnv, lead: Lead): Promise<void> {
  try {
    await api(env, 'POST', `/negotiations/${seg(lead.id)}/job-status`, {
      status: thumbtackStatus(lead), partnerStatusChangedAt: lead.statusAt ?? now(),
    });
  } catch (e) {
    if (e instanceof ThumbtackError && e.status === 403) {
      throw new ThumbtackError('Thumbtack не дал права менять статус. Нажмите внизу страницы «Войти заново»', 403);
    }
    throw e;
  }
}

export interface Business {
  id: string;
  name: string;
  receiving: boolean;
  phones: { id: string; phone: string; name: string }[];
}

export async function fetchBusinesses(env: TtEnv): Promise<Business[]> {
  const url = webhookUrl(env);
  return Promise.all((await list(env, '/businesses')).map(async (b) => {
    const id = String(b.businessID);
    const [hooks, phones] = await Promise.all([
      list(env, `/businesses/${seg(id)}/webhooks`),
      api(env, 'GET', `/businesses/${seg(id)}/associate-phone-numbers`),
    ]);
    return {
      id,
      name: String(b.name ?? ''),
      receiving: hooks.some((h) => h.webhookURL === url && h.enabled === true),
      phones: ((phones.phoneNumbers as Json[] | undefined) ?? [])
        .filter((p) => p.isDeleted !== true)
        .map((p) => ({ id: String(p.phoneNumberID), phone: String(p.phoneNumber), name: String(p.name ?? '') })),
    };
  }));
}

export async function createWebhook(env: TtEnv, businessId: string, username: string, password: string): Promise<void> {
  await api(env, 'POST', `/businesses/${seg(businessId)}/webhooks`, {
    webhookURL: webhookUrl(env),
    eventTypes: ['NegotiationCreatedV4', 'MessageCreatedV4', 'ReviewCreatedV4'],
    enabled: true,
    auth: { username, password },
  });
}

export async function addPhone(env: TtEnv, businessId: string, phoneNumber: string, name: string): Promise<void> {
  await api(env, 'POST', `/businesses/${seg(businessId)}/associate-phone-numbers`, { phoneNumber, ...(name && { name }) });
}

export async function removePhone(env: TtEnv, businessId: string, phoneId: string): Promise<void> {
  await api(env, 'DELETE', `/businesses/${seg(businessId)}/associate-phone-numbers/${seg(phoneId)}`);
}

// --- Admin routes ---

export const envOf = (req: Request): TtEnv =>
  new URL(req.url).searchParams.get('env') === 'staging' ? 'staging' : 'production';

/** Checks the sign-in and turns Thumbtack errors into an answer the page can show. */
export async function adminRoute(req: Request, run: (env: TtEnv) => Promise<Response>): Promise<Response> {
  const no = await refuse(req);
  if (no) return no;
  try {
    return await run(envOf(req));
  } catch (e) {
    // Not Thumbtack's own status: a 401 here would look like an expired admin sign-in.
    if (e instanceof ThumbtackError) return NextResponse.json({ error: e.message }, { status: e.status === 429 ? 429 : UPSTREAM_FAILED });
    throw e;
  }
}

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
export const isId = (v: unknown): v is string => typeof v === 'string' && /^\d{1,30}$/.test(v);
