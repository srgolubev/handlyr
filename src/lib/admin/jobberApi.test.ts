import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'jobber-'));
Object.assign(process.env, {
  ADMIN_DATA_DIR: dir, JOBBER_CLIENT_ID: 'test-id', JOBBER_CLIENT_SECRET: 'test-secret', JOBBER_API_VERSION: '2000-01-01',
});

let jobber: typeof import('./jobberApi').jobber;
let jobberReady: typeof import('./jobberApi').jobberReady;
let JobberError: typeof import('./jobberApi').JobberError;
before(async () => ({ jobber, jobberReady, JobberError } = await import('./jobberApi')));
after(() => rmSync(dir, { recursive: true, force: true }));

const file = path.join(dir, 'jobber-tokens.json');
const store = (access: string, expiresIn: number, refresh = 'first') =>
  writeFileSync(file, JSON.stringify({ access, refresh, expiresAt: Date.now() + expiresIn }));
const stored = () => JSON.parse(readFileSync(file, 'utf8')) as { access: string; refresh: string };

const json = (body: unknown, status = 200) => Response.json(body, { status });
type Handler = (init: RequestInit) => Response | Promise<Response>;
let token: Handler;
let api: Handler;
let tokenRequests: RequestInit[];
let apiRequests: RequestInit[];
let log: ReturnType<typeof mock.method<Console, 'error'>>;

beforeEach(() => {
  tokenRequests = [];
  apiRequests = [];
  token = () => json({ access_token: 'new-access', refresh_token: 'second', expires_in: 3600 });
  api = () => json({ data: { a: 1 } });
  globalThis.fetch = async (url, init = {}) => {
    if (String(url) === 'https://api.getjobber.com/api/oauth/token') {
      tokenRequests.push(init);
      return token(init);
    }
    assert.equal(String(url), 'https://api.getjobber.com/api/graphql');
    apiRequests.push(init);
    return api(init);
  };
  mock.restoreAll();
  log = mock.method(console, 'error', () => {});
  store('old-access', 3600_000);
});

const caught = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (e) {
    assert.ok(e instanceof JobberError);
    return e;
  }
  return assert.fail('expected a JobberError');
};
const bearer = (init: RequestInit) => new Headers(init.headers).get('authorization');
const later = <T>(value: T, ms: number) => new Promise<T>((done) => setTimeout(() => done(value), ms));

test('a call sends the query with the token and API version, and returns data', async () => {
  assert.deepEqual(await jobber('query Q($id: ID!) { a }', { id: '1' }), { a: 1 });
  const headers = new Headers(apiRequests[0].headers);
  assert.equal(headers.get('authorization'), 'Bearer old-access');
  assert.equal(headers.get('x-jobber-graphql-version'), '2000-01-01');
  assert.deepEqual(JSON.parse(String(apiRequests[0].body)), { query: 'query Q($id: ID!) { a }', variables: { id: '1' } });
  assert.equal(tokenRequests.length, 0);
});

test('without a sign-in nothing is requested', async () => {
  rmSync(file);
  assert.equal(await jobberReady(), false);
  await assert.rejects(jobber('query { a }'), /Сначала войдите в Jobber/);
  assert.equal(apiRequests.length + tokenRequests.length, 0);
});

test('two calls at once refresh the token once', async () => {
  store('old-access', -1);
  await Promise.all([jobber('query { a }'), jobber('query { a }')]);
  assert.equal(tokenRequests.length, 1);
  assert.deepEqual(Object.fromEntries(tokenRequests[0].body as URLSearchParams), {
    grant_type: 'refresh_token', refresh_token: 'first', client_id: 'test-id', client_secret: 'test-secret',
  });
  assert.deepEqual(apiRequests.map(bearer), ['Bearer new-access', 'Bearer new-access']);
  assert.equal(stored().refresh, 'second');
  assert.equal(await jobberReady(), true);
});

test('a refresh without a new refresh token keeps the old one', async () => {
  store('old-access', -1);
  token = () => json({ access_token: 'new-access', expires_in: 3600 });
  await jobber('query { a }');
  assert.equal(stored().refresh, 'first');
});

test('a 401 from the API refreshes once and repeats', async () => {
  api = (init) => (bearer(init) === 'Bearer old-access' ? json({}, 401) : json({ data: { a: 2 } }));
  assert.deepEqual(await jobber('query { a }'), { a: 2 });
  assert.equal(tokenRequests.length, 1);

  api = () => json({}, 401);
  apiRequests = [];
  assert.equal((await caught(jobber('query { a }'))).status, 401);
  assert.equal(apiRequests.length, 2);
});

test('invalid_grant signs out, wrong keys keep the tokens', async () => {
  store('old-access', -1);
  token = () => json({ error: 'invalid_client' }, 401);
  assert.equal((await caught(jobber('query { a }'))).status, 401);
  assert.equal(stored().refresh, 'first');

  token = () => json({ error: 'invalid_grant_type' }, 400); // another code, not a lost grant
  assert.equal((await caught(jobber('query { a }'))).oauthError, 'invalid_grant_type');
  assert.equal(stored().refresh, 'first');

  token = () => json({ error: 'invalid_grant' }, 400);
  const lost = await caught(jobber('query { a }'));
  assert.equal(lost.message, 'Доступ к Jobber закончился. Войдите в Jobber заново');
  assert.equal(lost.oauthError, 'invalid_grant');
  assert.equal(await jobberReady(), false);
});

test('GraphQL errors and userErrors become JobberError', async () => {
  api = () => json({ errors: [{ message: 'Field does not exist' }] });
  await assert.rejects(jobber('query { a }'), JobberError);

  api = () => json({ data: { b: { userErrors: [{ message: 'Bad address' }] } } });
  await assert.rejects(jobber('mutation { b }'), /Bad address/);

  api = () => json({ data: { b: { userErrors: [] } } });
  assert.deepEqual(await jobber('mutation { b }'), { b: { userErrors: [] } });

  api = () => json({});
  await assert.rejects(jobber('query { a }'), JobberError);
});

test('throttling asks to wait', async () => {
  for (const answer of [json({ errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] }), json({}, 429)]) {
    api = () => answer;
    const error = await caught(jobber('query { a }'));
    assert.equal(error.message, 'Jobber просит подождать. Попробуйте через минуту');
    assert.equal(error.status, 429);
  }
});

test('only the status and operation name are logged', async () => {
  api = () => json({ errors: [{ message: 'private detail' }] }, 500);
  await caught(jobber('mutation CreateClient($name: String) { c }', { name: 'private name' }));
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['Jobber API CreateClient: 500']]);
});

test('a call that times out rejects with status 0', async () => {
  api = (init) => new Promise((_, reject) => {
    const alive = setTimeout(() => {}, 5000);
    init.signal!.addEventListener('abort', () => { clearTimeout(alive); reject(init.signal!.reason); });
  });
  assert.equal((await caught(jobber('query { a }', {}, 20))).status, 0);
});

test('the timeout covers a slow refresh, which still saves the new token', async () => {
  store('old-access', -1);
  token = () => later(json({ access_token: 'new-access', refresh_token: 'second' }), 80);
  assert.equal((await caught(jobber('query { a }', {}, 20))).status, 0);
  assert.equal(apiRequests.length, 0);
  await later(null, 150);
  assert.equal(stored().refresh, 'second');
});

test('timeouts and failed refreshes are logged the same way', async () => {
  const lines = () => log.mock.calls.map((c) => c.arguments);
  api = (init) => new Promise((_, reject) => {
    const alive = setTimeout(() => {}, 5000);
    init.signal!.addEventListener('abort', () => { clearTimeout(alive); reject(init.signal!.reason); });
  });
  await caught(jobber('query Slow { a }', {}, 20));
  store('old-access', -1);
  token = () => json({ error: 'invalid_client', error_description: 'private detail' }, 401);
  await caught(jobber('query Visits { a }'));
  assert.deepEqual(lines(), [['Jobber API Slow: 0'], ['Jobber API Visits: 401']]);
});
