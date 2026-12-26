import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { isSignedIn } from './auth';
import { jsonFile } from './jsonFile';

// Jobber GraphQL API: https://developer.getjobber.com/docs

const AUTH = 'https://api.getjobber.com/api/oauth';
const API = 'https://api.getjobber.com/api/graphql';
const REDIRECT = 'https://handlyr.org/api/jobber/callback';

const clientId = process.env.JOBBER_CLIENT_ID;
const secret = process.env.JOBBER_CLIENT_SECRET;
const version = process.env.JOBBER_API_VERSION;
const hasKeys = () => Boolean(clientId && secret && version);

interface Tokens {
  access: string;
  refresh: string;
  /** Milliseconds. */
  expiresAt: number;
  /** Jobber took the access back or refused to renew it. A new sign-in is needed. */
  ended?: boolean;
}
const noTokens = (): Tokens => ({ access: '', refresh: '', expiresAt: 0 });
const file = jsonFile<Tokens>('jobber-tokens.json', noTokens);

export async function jobberReady() {
  if (!hasKeys()) return false;
  const { refresh, ended } = await file.read();
  return refresh !== '' && !ended;
}
export const jobberEnded = async () => hasKeys() && (await file.read()).ended === true;

/**
 * The message is for the owner, in Russian. `status` is Jobber's answer, 0 when there was none.
 * `unknown` means the request left and may have been carried out. Without it, it surely wasn't.
 * `details` are codes and field names, safe to log.
 */
export class JobberError extends Error {
  constructor(message: string, readonly status = 0, readonly oauthError = '', readonly unknown = false, readonly details = '') {
    super(message);
  }
}

const silent = (unknown = false) => new JobberError('Jobber не отвечает. Попробуйте ещё раз', 0, '', unknown);

// --- Sign-in (OAuth 2.0 authorization code with PKCE) ---

const STATE_COOKIE = 'handlyr_jobber_state';

const go = (location: string) =>
  new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
const back = (result: string) => go(`/admin/settings?jobber=${result}#jobber`);

export async function startJobber(): Promise<Response> {
  if (!hasKeys()) return back('nokeys');
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  (await cookies()).set(STATE_COOKIE, `${state}.${verifier}`, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/jobber', maxAge: 900,
  });
  const query = new URLSearchParams({
    response_type: 'code', client_id: clientId!, redirect_uri: REDIRECT, state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  });
  return go(`${AUTH}/authorize?${query}`);
}

export async function finishJobber(req: Request): Promise<Response> {
  if (!(await isSignedIn())) return back('signin');
  const jar = await cookies();
  const [state, verifier] = jar.get(STATE_COOKIE)?.value.split('.') ?? [];
  jar.delete({ name: STATE_COOKIE, path: '/api/jobber' });
  const query = new URL(req.url).searchParams;
  // The state ties this answer to the button pressed in this browser.
  if (!state || !verifier || state !== query.get('state')) return back('state');
  const code = query.get('code');
  if (!code) {
    console.error('Jobber sign-in refused:', query.get('error')?.slice(0, 60));
    return back(query.get('error') === 'access_denied' ? 'denied' : 'failed');
  }
  try {
    const tokens = await requestTokens({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier });
    if (!tokens.refresh) throw new JobberError('Jobber не дал постоянный доступ');
    await file.locked(() => file.write(tokens));
    return back('ok');
  } catch (e) {
    console.error('Jobber sign-in failed:', (e as Error).message);
    return back('failed');
  }
}

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: 'no-store', redirect: 'error' });
  } catch {
    throw silent(url === API);
  }
}

async function requestTokens(form: Record<string, string>): Promise<Tokens> {
  const res = await send(`${AUTH}/token`, {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: new URLSearchParams({ ...form, client_id: clientId!, client_secret: secret! }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) ?? {};
  if (!res.ok || typeof body.access_token !== 'string') {
    const code = typeof body.error === 'string' ? body.error : '';
    throw new JobberError(`Jobber не выдал доступ (${String(body.error ?? res.status).slice(0, 60)})`, res.status, code);
  }
  return {
    access: body.access_token,
    refresh: typeof body.refresh_token === 'string' ? body.refresh_token : '',
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
  };
}

/** A refresh token works once, so refreshing is serialized. `stale` is a token Jobber just refused. */
function accessToken(stale = ''): Promise<string> {
  return file.locked(async () => {
    const now = await file.read();
    if (!hasKeys() || !now.refresh) throw new JobberError('Сначала войдите в Jobber');
    if (now.access !== stale && now.expiresAt - Date.now() > 60_000) return now.access;
    try {
      const next = await requestTokens({ grant_type: 'refresh_token', refresh_token: now.refresh });
      await file.write({ ...next, refresh: next.refresh || now.refresh });
      return next.access;
    } catch (e) {
      // `invalid_grant` means the grant itself is gone. A 401 with another code may be wrong keys on the server,
      // so the tokens are kept. Anything else says nothing about the sign-in.
      if (!(e instanceof JobberError) || (e.oauthError !== 'invalid_grant' && e.status !== 401)) throw e;
      console.error(`Jobber refresh: ${e.status}${/^\w{1,60}$/.test(e.oauthError) ? ` ${e.oauthError}` : ''}`);
      await file.write(e.oauthError === 'invalid_grant' ? { ...noTokens(), ended: true } : { ...now, ended: true });
      throw new JobberError('Доступ к Jobber закончился. Войдите в Jobber заново', e.status, e.oauthError);
    }
  });
}

/** Stops waiting on abort but lets the work finish: a rotated refresh token must still be saved. */
function within<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(silent());
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

// --- API calls ---

interface Answer {
  data?: Record<string, unknown>;
  errors?: Problem[];
}
interface Problem { path?: unknown; extensions?: { code?: unknown } }

/** What may be logged of errors: codes and paths, never a message or anything that could be somebody's text. */
const detailsOf = (problems: Problem[]) => problems.slice(0, 5).flatMap(({ path, extensions }) =>
  [extensions?.code, Array.isArray(path) && path.join('.')].filter((v) => typeof v === 'string' && /^[\w.]{1,100}$/.test(v))).join(' ');

/**
 * Runs a query or mutation. `timeout` covers the whole call, sign-in refresh included.
 * Only a 401 is repeated: that request was refused.
 */
export async function jobber<T>(query: string, variables: object = {}, timeout = 15_000): Promise<T> {
  try {
    return await call<T>(query, variables, timeout);
  } catch (e) {
    const operation = /^\s*(query|mutation)\b\s*(\w*)/.exec(query);
    const status = e instanceof JobberError ? e.status : 0;
    const details = e instanceof JobberError && e.details ? ` ${e.details}` : '';
    console.error(`Jobber API ${operation?.[2] || operation?.[1] || 'query'}: ${status}${details}`);
    throw e;
  }
}

async function call<T>(query: string, variables: object, timeout: number): Promise<T> {
  const signal = AbortSignal.timeout(timeout);
  const request = (token: string) => send(API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json',
      'X-JOBBER-GRAPHQL-VERSION': version!,
    },
    body: JSON.stringify({ query, variables }),
    signal,
  });
  const token = await within(accessToken(), signal);
  let res = await request(token);
  if (res.status === 401) res = await request(await within(accessToken(token), signal));

  const answer: Answer | null = await res.json().catch(() => null);
  if (res.ok && !answer?.data && !answer?.errors?.length) throw silent(true);

  // With "data" next to its errors a request was run, at least in part. A 5xx may come from a proxy in between.
  const ran = res.status >= 500 || (res.ok && answer?.data !== undefined);
  const fail = (message: string, status = res.status, unknown = false, problems = answer?.errors ?? []): never => {
    throw new JobberError(message, status, '', unknown, detailsOf(problems));
  };
  const busy = 'Jobber просит подождать. Попробуйте через минуту';
  if (res.status === 429 || answer?.errors?.some((e) => e.extensions?.code === 'THROTTLED')) fail(busy, 429);
  if (res.status === 401) fail('Jobber не принял вход. Войдите в Jobber заново');
  if (!res.ok || answer?.errors?.length || !answer?.data) fail(res.ok ? 'Jobber вернул ошибку' : `Jobber вернул ошибку ${res.status}`, res.status, ran);

  const data = answer!.data!;
  const refused = Object.values(data).flatMap((field) => (field as { userErrors?: (Problem & { message: string })[] } | null)?.userErrors ?? []);
  if (refused.length) fail(`Jobber не принял данные: ${refused.map((e) => e.message).join('; ').slice(0, 300)}`, res.status, false, refused);
  return data as T;
}
