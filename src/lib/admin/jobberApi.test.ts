import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';
import { jar } from '../../../scripts/testCookies';

const dir = mkdtempSync(path.join(tmpdir(), 'jobber-'));
Object.assign(process.env, {
  ADMIN_DATA_DIR: dir, JOBBER_CLIENT_ID: 'test-id', JOBBER_CLIENT_SECRET: 'test-secret', JOBBER_API_VERSION: '2000-01-01',
  ADMIN_PASSWORD_HASH: `${'0'.repeat(32)}:${'0'.repeat(128)}`,
});

let jobber: typeof import('./jobberApi').jobber;
let jobberEnded: typeof import('./jobberApi').jobberEnded;
let jobberReady: typeof import('./jobberApi').jobberReady;
let JobberError: typeof import('./jobberApi').JobberError;
let startJobber: typeof import('./jobberApi').startJobber;
let finishJobber: typeof import('./jobberApi').finishJobber;
before(async () => ({ jobber, jobberEnded, jobberReady, JobberError, startJobber, finishJobber } = await import('./jobberApi')));
after(() => rmSync(dir, { recursive: true, force: true }));

const file = path.join(dir, 'jobber-tokens.json');
const store = (access: string, expiresIn: number, refresh = 'first') =>
  writeFileSync(file, JSON.stringify({ access, refresh, expiresAt: Date.now() + expiresIn }));
const stored = () => JSON.parse(readFileSync(file, 'utf8')) as { access: string; refresh: string };
const ENDED = 'Доступ к Jobber закончился. Войдите в Jobber заново';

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
/** Never answers until the caller gives up. */
const hang: Handler = (init) => new Promise((_, reject) => {
  const alive = setTimeout(() => {}, 5000);
  init.signal!.addEventListener('abort', () => { clearTimeout(alive); reject(init.signal!.reason); });
});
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

test('invalid_grant signs out, a 401 keeps the tokens but ends the sign-in', async () => {
  store('old-access', -1);
  token = () => json({ error: 'invalid_client' }, 401);
  assert.equal((await caught(jobber('query { a }'))).status, 401);
  assert.equal(stored().refresh, 'first');
  assert.deepEqual([await jobberEnded(), await jobberReady()], [true, false]);

  store('old-access', -1);
  token = () => json({ error: 'invalid_grant_type' }, 400); // another code, not a lost grant
  assert.equal((await caught(jobber('query { a }'))).oauthError, 'invalid_grant_type');
  assert.equal(stored().refresh, 'first');
  assert.equal(await jobberEnded(), false);

  token = () => json({ error: 'invalid_grant' }, 400);
  const lost = await caught(jobber('query { a }'));
  assert.equal(lost.message, ENDED);
  assert.equal(lost.oauthError, 'invalid_grant');
  assert.equal(stored().refresh, '');
  assert.equal(await jobberReady(), false);
  assert.equal(await jobberEnded(), true);
});

test('a 401 to a refresh ends the sign-in whatever the body says', async () => {
  const answers: [Handler, string][] = [
    [() => new Response('', { status: 401 }), ''],
    [() => new Response('<html>private</html>', { status: 401 }), ''],
    [() => json(null, 401), ''],
    [() => json({ error: 'invalid_client', error_description: 'private detail' }, 401), 'invalid_client'],
    [() => json({ error: 'private text' }, 401), 'private text'],
  ];
  for (const [answer, code] of answers) {
    store('old-access', -1);
    const before = stored();
    token = answer;
    log.mock.resetCalls();
    const refused = await caught(jobber('query Q { a }'));
    assert.deepEqual([refused.message, refused.status, refused.oauthError], [ENDED, 401, code]);
    assert.deepEqual(stored(), { ...before, ended: true });
    assert.deepEqual([await jobberEnded(), await jobberReady()], [true, false]);
    const line = code === 'invalid_client' ? 'Jobber refresh: 401 invalid_client' : 'Jobber refresh: 401';
    assert.deepEqual(log.mock.calls.map((c) => c.arguments), [[line], ['Jobber API Q: 401']]);
  }
  assert.equal(apiRequests.length, 0);
});

test('a refresh refused after the API refused the token ends the sign-in too', async () => {
  api = () => json({}, 401);
  token = () => new Response('', { status: 401 });
  assert.equal((await caught(jobber('query { a }'))).message, ENDED);
  assert.equal(await jobberEnded(), true);
});

test('two calls at once during a refusal both fail and keep the tokens', async () => {
  store('old-access', -1);
  const before = stored();
  token = () => later(new Response('', { status: 401 }), 10);
  const errors = await Promise.all([caught(jobber('query { a }')), caught(jobber('query { a }'))]);
  assert.deepEqual(errors.map((e) => e.message), [ENDED, ENDED]);
  assert.deepEqual(stored(), { ...before, ended: true });
  assert.equal(log.mock.calls.filter((c) => c.arguments[0] === 'Jobber refresh: 401').length, tokenRequests.length);
  assert.equal(apiRequests.length, 0);
});

test('a refresh that failed in another way leaves the file alone', async () => {
  const failures: Handler[] = [
    () => new Response('', { status: 503 }),
    () => new Response('', { status: 429 }),
    () => json({ error: 'invalid_request' }, 400),
    () => { throw new DOMException('timed out', 'TimeoutError'); },
    () => { throw new TypeError('network'); },
  ];
  for (const failure of failures) {
    store('old-access', -1);
    const before = readFileSync(file, 'utf8');
    token = failure;
    await caught(jobber('query { a }'));
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.deepEqual([await jobberEnded(), await jobberReady()], [false, true]);
  }
});

test('a later refresh or sign-in clears the mark of a refusal', async () => {
  const refuse = async () => {
    store('old-access', -1);
    token = () => new Response('', { status: 401 });
    await caught(jobber('query { a }'));
    assert.equal(await jobberEnded(), true);
    token = () => json({ access_token: 'new-access', refresh_token: 'second' });
  };
  await refuse(); // the keys on the server are right again
  await jobber('query { a }');
  assert.deepEqual([await jobberEnded(), await jobberReady()], [false, true]);

  await refuse();
  const state = (await pressSignIn()).searchParams.get('state');
  assert.equal(await finish(`code=abc&state=${state}`), '/admin/settings?jobber=ok#jobber');
  assert.deepEqual([await jobberEnded(), await jobberReady()], [false, true]);
});

test('only a lost sign-in counts as ended, until the next one', async () => {
  assert.equal(await jobberEnded(), false); // a file from before the mark
  rmSync(file);
  assert.equal(await jobberEnded(), false);
  store('old-access', -1);
  token = () => json({ error: 'invalid_grant' }, 400);
  await caught(jobber('query { a }'));
  await caught(jobber('query { a }')); // nothing to refresh with any more
  assert.equal(await jobberEnded(), true);
  token = () => json({ access_token: 'new-access', refresh_token: 'second' });
  const state = (await pressSignIn()).searchParams.get('state');
  assert.equal(await finish(`code=abc&state=${state}`), '/admin/settings?jobber=ok#jobber');
  assert.deepEqual([await jobberEnded(), await jobberReady()], [false, true]);
});

test('codes and paths of errors are logged, never their messages', async () => {
  const lines = async (answer: unknown) => {
    api = () => json(answer);
    log.mock.resetCalls();
    await caught(jobber('mutation M { a }'));
    return log.mock.calls.map((c) => c.arguments);
  };
  const errors = [{ message: 'private detail', path: ['a', 0, 'b'], extensions: { code: 'INTERNAL' } }, { message: 'private', path: ['private name'], extensions: { code: 'private text' } }];
  assert.deepEqual(await lines({ data: { a: null }, errors }), [['Jobber API M: 200 INTERNAL a.0.b']]);
  assert.deepEqual(await lines({ data: { a: { userErrors: [{ message: 'private detail', path: ['input', 'phones', '0'] }, { message: 'private' }] } } }), [['Jobber API M: 200 input.phones.0']]);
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
  api = hang;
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
  api = hang;
  await caught(jobber('query Slow { a }', {}, 20));
  store('old-access', -1);
  token = () => json({ error: 'invalid_client', error_description: 'private detail' }, 401);
  await caught(jobber('query Visits { a }'));
  assert.deepEqual(lines(), [['Jobber API Slow: 0'], ['Jobber refresh: 401 invalid_client'], ['Jobber API Visits: 401']]);
});

test('an unknown outcome is told apart from a request that was refused or never sent', async () => {
  const outcome = async (handler: Handler, timeout?: number) => {
    api = handler;
    const { status, unknown } = await caught(jobber('mutation M { a }', {}, timeout));
    return [status, unknown];
  };
  assert.deepEqual(await outcome(() => new Response('<html>')), [0, true]); // 200 that can't be read
  assert.deepEqual(await outcome(() => json({})), [0, true]);
  assert.deepEqual(await outcome(() => json([])), [0, true]);
  assert.deepEqual(await outcome(hang, 20), [0, true]);
  assert.deepEqual(await outcome(() => { throw new TypeError('network'); }), [0, true]);
  assert.deepEqual(await outcome(() => new Response('', { status: 502 })), [502, true]);
  // It ran, and something failed on the way.
  assert.deepEqual(await outcome(() => json({ data: null, errors: [{ message: 'x' }] })), [200, true]);

  assert.deepEqual(await outcome(() => json({ errors: [{ message: 'No such field' }] })), [200, false]);
  assert.deepEqual(await outcome(() => json({ data: { a: { userErrors: [{ message: 'x' }] } } })), [200, false]);
  assert.deepEqual(await outcome(() => json({ data: null, errors: [{ message: 'x', extensions: { code: 'THROTTLED' } }] })), [429, false]);
  assert.deepEqual(await outcome(() => json({}, 403)), [403, false]);
  assert.deepEqual(await outcome(() => json({}, 401)), [401, false]);

  store('old-access', -1);
  token = () => { throw new TypeError('network'); };
  apiRequests = [];
  assert.deepEqual(await outcome(() => json({})), [0, false]);
  rmSync(file);
  assert.deepEqual(await outcome(() => json({})), [0, false]);
  assert.equal(apiRequests.length, 0);
});

test('a mutation is sent once when its outcome is unknown', async () => {
  api = () => new Response('', { status: 503 });
  await caught(jobber('mutation M { a }'));
  api = hang;
  await caught(jobber('mutation M { a }', {}, 20));
  assert.equal(apiRequests.length, 2);
});

test('an answer already read is kept when the time runs out just after', async () => {
  api = (init) => {
    const res = json({});
    // The body arrives, then the timer fires before anyone looks at it.
    res.json = () => new Promise((done) => init.signal!.addEventListener('abort', () => done({ data: { a: 3 } })));
    setTimeout(() => {}, 60);
    return res;
  };
  assert.deepEqual(await jobber('mutation M { a }', {}, 20), { a: 3 });
});

test('two calls refused with 401 at once refresh the token once', async () => {
  let refused = 0;
  api = async (init) => {
    if (bearer(init) !== 'Bearer old-access') return json({ data: { a: 2 } });
    refused++;
    while (refused < 2) await later(null, 1); // both are out with the old token
    return json({}, 401);
  };
  assert.deepEqual(await Promise.all([jobber('query { a }'), jobber('query { a }')]), [{ a: 2 }, { a: 2 }]);
  assert.equal(tokenRequests.length, 1);
  assert.equal(apiRequests.length, 4);
});

test('userErrors are found in every field', async () => {
  api = () => json({ data: { a: { userErrors: [] }, b: { userErrors: [{ message: 'Bad phone' }] } } });
  await assert.rejects(jobber('mutation { a b }'), /Bad phone/);
});

/** Signs in to the admin, then presses "sign in to Jobber". Returns the address Jobber is opened at. */
async function pressSignIn(): Promise<URL> {
  const { startSession } = await import('./auth');
  jar.clear();
  await startSession();
  return new URL((await startJobber()).headers.get('location')!);
}
const finish = async (query: string) =>
  (await finishJobber(new Request(`https://handlyr.org/api/jobber/callback?${query}`))).headers.get('location');

test('the sign-in exchanges the code and keeps the tokens', async () => {
  rmSync(file);
  const { searchParams } = await pressSignIn();
  assert.equal(searchParams.get('client_id'), 'test-id');
  assert.equal(await finish(`code=abc&state=${searchParams.get('state')}`), '/admin/settings?jobber=ok#jobber');
  const sent = Object.fromEntries(tokenRequests[0].body as URLSearchParams);
  assert.equal(sent.grant_type, 'authorization_code');
  assert.equal(sent.code, 'abc');
  assert.equal(createHash('sha256').update(sent.code_verifier).digest('base64url'), searchParams.get('code_challenge'));
  assert.deepEqual([stored().access, stored().refresh], ['new-access', 'second']);
  // The state works once.
  assert.equal(await finish(`code=abc&state=${searchParams.get('state')}`), '/admin/settings?jobber=state#jobber');
});

test('a sign-in that is not from this browser, or was refused, changes nothing', async () => {
  const before = stored();
  await pressSignIn();
  assert.equal(await finish('code=abc&state=other'), '/admin/settings?jobber=state#jobber');
  const state = (await pressSignIn()).searchParams.get('state');
  assert.equal(await finish(`error=access_denied&state=${state}`), '/admin/settings?jobber=denied#jobber');
  await pressSignIn();
  jar.delete('handlyr_admin');
  assert.equal(await finish(`code=abc&state=${state}`), '/admin/settings?jobber=signin#jobber');
  assert.equal(tokenRequests.length, 0);

  const again = (await pressSignIn()).searchParams.get('state');
  token = () => json({ access_token: 'only-access' }); // no lasting access
  assert.equal(await finish(`code=abc&state=${again}`), '/admin/settings?jobber=failed#jobber');
  assert.deepEqual(stored(), before);
});
