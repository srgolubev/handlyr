import 'server-only';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import OpenAI from 'openai';
import { AiError, type Part, type Question } from './aiError';
import { jsonFile } from './jsonFile';

// "Sign in with ChatGPT" for open-source apps: requests are paid by the owner's ChatGPT plan.
// https://developers.openai.com/siwc/token-sharing-open-source

const ISSUER = 'https://auth.openai.com';
// Local tests only: a fake OpenAI. Ignored in a production build.
const MOCK = process.env.NODE_ENV === 'development' ? process.env.OPENAI_MOCK_URL : undefined;
const AUTH = MOCK ?? ISSUER;
const API = 'https://api.openai.com/v1';
const API_URL = MOCK ? `${MOCK}/v1` : API;

const NEW_CLIENT = 'dynamic_agent_client';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
/** OpenAI allows only this kind of address. Nothing listens there: the owner copies it from the browser. */
const REDIRECT = 'http://127.0.0.1:1455/auth/callback';
const ATTEMPT_LIFE = 15 * 60_000;

interface Account { clientId: string; subject: string; email: string }
interface Saved {
  /** Names this server for OpenAI. Made once. */
  hostId: string;
  attempt?: { state: string; nonce: string; verifier: string; clientId: string; at: number };
  /** Kept after signing out, so signing in again uses the same registration. */
  account?: Account;
  tokens?: { access: string; refresh: string; expiresAt: number };
}

const file = jsonFile<Saved>('chatgpt.json', () => ({ hostId: `urn:uuid:${randomUUID()}` }));
const keys = createRemoteJWKSet(new URL(`${AUTH}/.well-known/jwks.json`));

export interface ChatgptState { connected: boolean; email: string; known: boolean }

export async function chatgptState(): Promise<ChatgptState> {
  const { account, tokens } = await file.read();
  return { connected: Boolean(tokens), email: account?.email ?? '', known: Boolean(account) };
}

// --- Sign-in ---

const random = () => randomBytes(32).toString('base64url');

/** The OpenAI page where the owner allows access. `fresh` registers anew instead of using the saved account. */
export function startSignIn(fresh: boolean): Promise<string> {
  return file.locked(async () => {
    const saved = await file.read();
    const clientId = fresh ? '' : (saved.account?.clientId ?? '');
    const attempt = { state: random(), nonce: random(), verifier: random(), clientId, at: Date.now() };
    await file.write({ ...saved, attempt });
    return `${AUTH}/api/accounts/authorize?${new URLSearchParams({
      client_id: clientId || NEW_CLIENT,
      ...(clientId ? {} : { agent_name_hint: 'Handlyr' }),
      ext_agent_host_id: saved.hostId,
      response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES, resource: API,
      state: attempt.state, nonce: attempt.nonce,
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(attempt.verifier).digest('base64url'),
    })}`;
  });
}

/** Finishes sign-in with the address the browser ended up at. */
export function finishSignIn(address: string): Promise<void> {
  return file.locked(async () => {
    const saved = await file.read();
    const { attempt } = saved;
    const full = address.startsWith('127.0.0.1') ? `http://${address}` : address; // Some browsers hide the start.
    const url = URL.canParse(full) ? new URL(full) : null;
    if (!url || url.origin + url.pathname !== REDIRECT) throw new AiError('Это не тот адрес. Он начинается с http://127.0.0.1:1455');
    const query = url.searchParams;
    if (!attempt || Date.now() - attempt.at > ATTEMPT_LIFE || query.get('state') !== attempt.state) {
      throw new AiError('Этот адрес устарел. Нажмите «Войти в ChatGPT» и пройдите вход заново');
    }
    // The address works once, whatever happens next.
    const rest = { ...saved, attempt: undefined };
    await file.write(rest);
    if (query.get('error') === 'access_denied') throw new AiError('Вы не разрешили доступ в ChatGPT');
    const code = query.get('code');
    const issued = query.get('client_id');
    const clientId = attempt.clientId || issued;
    if (!code || !clientId || clientId === NEW_CLIENT || (issued && issued !== clientId)) throw new AiError('ChatGPT не завершил вход. Попробуйте ещё раз');

    const got = await requestTokens({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: attempt.verifier, redirect_uri: REDIRECT });
    const claims = await jwtVerify(got.idToken, keys, { issuer: ISSUER, audience: clientId, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'] })
      .then((r) => r.payload, () => null);
    if (!claims?.sub || claims.nonce !== attempt.nonce) throw new AiError('Не удалось проверить вход в ChatGPT. Попробуйте ещё раз');
    if (attempt.clientId && claims.sub !== saved.account?.subject) throw new AiError('Это другой аккаунт ChatGPT. Нажмите «Войти в другой аккаунт»');
    if (!got.scope.split(' ').includes(PLAN_SCOPE)) throw new AiError('ChatGPT не разрешил тратить лимиты подписки. Войдите ещё раз и дайте это разрешение');
    if (!got.refresh) throw new AiError('ChatGPT не дал постоянный доступ. Попробуйте ещё раз');
    await file.write({
      ...rest,
      account: { clientId, subject: claims.sub, email: typeof claims.email === 'string' ? claims.email : '' },
      tokens: { access: got.access, refresh: got.refresh, expiresAt: got.expiresAt },
    });
  });
}

/** Signs out here and at OpenAI. False when OpenAI didn't confirm. */
export function signOut(): Promise<boolean> {
  return file.locked(async () => {
    const saved = await file.read();
    const { tokens, account } = saved;
    if (!tokens || !account) return true;
    const revoked = await post('/api/accounts/oauth/revoke', { token: tokens.refresh, token_type_hint: 'refresh_token', client_id: account.clientId })
      .then((r) => r.ok, () => false);
    const rest = { ...saved, tokens: undefined, attempt: undefined };
    await file.write(rest);
    await file.write(rest); // Twice: the first write leaves the old tokens in the backup copy.
    return revoked;
  });
}

const post = (path: string, form: Record<string, string>) => fetch(AUTH + path, {
  method: 'POST', headers: { Accept: 'application/json' }, body: new URLSearchParams(form),
  cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
});

/** OpenAI refused the sign-in for good: only a new one helps. */
class SignInEnded extends AiError {}
const ENDED = ['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'];

async function requestTokens(form: Record<string, string>) {
  const res = await post('/api/accounts/oauth/token', { ...form, resource: API }).catch(() => {
    throw new AiError('OpenAI не отвечает. Попробуйте ещё раз');
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.access_token !== 'string') {
    const error = String((typeof body.error === 'object' ? body.error?.code : body.error) ?? '').slice(0, 60);
    console.error('ChatGPT sign-in failed:', res.status, error);
    if (ENDED.includes(error)) throw new SignInEnded('Вход в ChatGPT закончился. Войдите заново в настройках');
    throw new AiError('ChatGPT не дал доступ. Попробуйте ещё раз');
  }
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    access: body.access_token as string, refresh: text(body.refresh_token), idToken: text(body.id_token), scope: text(body.scope),
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
  };
}

/** A refresh token works once, so refreshing is serialized. */
function accessToken(): Promise<string> {
  return file.locked(async () => {
    const saved = await file.read();
    const { tokens, account } = saved;
    if (!tokens || !account) throw new AiError('ChatGPT не подключён. Войдите в него в настройках или выберите Claude');
    if (tokens.expiresAt - Date.now() > 5 * 60_000) return tokens.access;
    try {
      const next = await requestTokens({ grant_type: 'refresh_token', client_id: account.clientId, refresh_token: tokens.refresh });
      await file.write({ ...saved, tokens: { access: next.access, refresh: next.refresh || tokens.refresh, expiresAt: next.expiresAt } });
      return next.access;
    } catch (e) {
      if (e instanceof SignInEnded) await file.write({ ...saved, tokens: undefined });
      throw e;
    }
  });
}

// --- Requests ---

export interface ChatgptModel { id: string; name: string }

/** Models this ChatGPT plan offers, in OpenAI's order. */
export async function chatgptModels(): Promise<ChatgptModel[]> {
  const token = await accessToken();
  const res = await fetch(`${API_URL}/models`, {
    headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) {
    console.error('ChatGPT models failed:', res?.status ?? 'no answer');
    throw new AiError(explain(res?.status, ''));
  }
  const { models } = (await res.json().catch(() => ({}))) as { models?: { slug?: string; display_name?: string; visibility?: string }[] };
  return (models ?? []).flatMap((m) => (m.visibility === 'list' && m.slug ? [{ id: m.slug, name: m.display_name || m.slug }] : []));
}

function explain(status: number | undefined, code: string): string {
  if (code === 'subscription_sharing_usage_limit_exceeded' || status === 429) return 'Лимит подписки ChatGPT закончился. Подождите или выберите Claude в настройках';
  if (code === 'subscription_sharing_user_not_eligible') return 'Ваша подписка ChatGPT не разрешает такие запросы. Выберите Claude в настройках';
  if (status === 401) return 'ChatGPT не принял вход. Войдите в него заново в настройках';
  if (status === 403) return 'ChatGPT отказал в доступе. Войдите в него заново в настройках или выберите Claude';
  if (status === 400 || status === 404) return 'ChatGPT отклонил запрос. Попробуйте другую модель в настройках';
  return 'ChatGPT не ответил. Попробуйте ещё раз';
}

class Failed extends Error {
  constructor(readonly status: number | undefined, readonly code: string) {
    super('ChatGPT failed');
  }
}

/** The sign-in or the plan is the problem: the same question without photos would fail too. */
const hopeless = ({ status, code }: Failed) => [401, 403, 429].includes(status ?? 0) || code.startsWith('subscription_sharing');

const toChatgpt = (p: Part) => (p.type === 'text'
  ? { type: 'input_text' as const, text: p.text }
  : { type: 'input_image' as const, image_url: `data:image/jpeg;base64,${p.jpeg}`, detail: 'auto' as const });

/** Asks ChatGPT for JSON that fits the schema. Returns its text. */
export async function askChatgpt(model: string, { system, schema, content, lighter }: Question): Promise<string> {
  const client = new OpenAI({ apiKey: await accessToken(), baseURL: API_URL, organization: null, project: null, maxRetries: 0 });
  // One limit for the whole answer: the web server in front of the site gives up after a minute, and photos and the calendar come first.
  const signal = AbortSignal.timeout(50_000);

  async function ask(parts: Part[]): Promise<string> {
    let answer = '';
    try {
      const stream = await client.responses.create({
        model, instructions: system, store: false, stream: true,
        input: [{ role: 'user', content: parts.map(toChatgpt) }],
        text: { format: { type: 'json_schema', name: 'answer', strict: true, schema } },
      }, { signal });
      for await (const event of stream) {
        // The last text is the answer; earlier ones can be the model's notes.
        if (event.type === 'response.output_text.done') answer = event.text;
        else if (event.type === 'response.completed') return answer;
        else if (event.type === 'response.failed') throw new Failed(undefined, event.response.error?.code ?? '');
        else if (event.type === 'error') throw new Failed(undefined, event.code ?? '');
        else if (event.type === 'response.incomplete') throw new Failed(undefined, 'incomplete');
      }
    } catch (e) {
      if (e instanceof OpenAI.APIError) throw new Failed(e.status, e.code ?? '');
      throw e;
    }
    throw new Failed(undefined, 'interrupted');
  }

  try {
    return await ask(content).catch((e) => {
      // OpenAI refuses a photo in several ways, so any other failure is tried once without photos.
      if (lighter && e instanceof Failed && !hopeless(e)) {
        console.error('ChatGPT failed with photos:', e.status ?? '', e.code);
        return ask(lighter);
      }
      throw e;
    });
  } catch (e) {
    const { status, code } = e instanceof Failed ? e : new Failed(undefined, '');
    // Only the kind of failure is logged: messages could quote the customer.
    console.error('ChatGPT failed:', (e as Error).name, status ?? '', code);
    throw new AiError(explain(status, code));
  }
}
