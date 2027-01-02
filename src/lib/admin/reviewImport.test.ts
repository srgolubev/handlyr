import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'reviews-'));
Object.assign(process.env, { ADMIN_DATA_DIR: dir, JOBBER_CLIENT_ID: 'id', JOBBER_CLIENT_SECRET: 'secret', JOBBER_API_VERSION: '2000-01-01' });
let importReviews: typeof import('./reviewImport').importReviews;
let readCheck: typeof import('./reviewImport').readCheck;
let checkLine: typeof import('./reviewImport').checkLine;
let startReviewImport: typeof import('./reviewImport').startReviewImport;
let addContact: typeof import('./store').addContact;
before(async () => {
  ({ checkLine, importReviews, readCheck, startReviewImport } = await import('./reviewImport'));
  ({ addContact } = await import('./store'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const client = (n: number, name: string, number: string) =>
  ({ id: Buffer.from(`gid://Jobber/Client/${n}`).toString('base64'), name, phones: [{ number, normalizedPhoneNumber: `+1${number}`, primary: true }] });
const job = (c: object, day = '2027-01-05') =>
  ({ id: day, title: 'TV mounting', startAt: `${day}T15:00:00Z`, createdAt: `${day}T15:00:00Z`, completedAt: `${day}T18:00:00Z`, jobStatus: 'archived', total: 90, client: c });
const list = (nodes: unknown[], next: string | null = null) => Response.json({ data: { list: { nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } } } });

const file = (name: string) => path.join(dir, name);
const contacts = () => (existsSync(file('contacts.json')) ? JSON.parse(readFileSync(file('contacts.json'), 'utf8')) as { id: string; name: string }[] : []);
const names = () => contacts().map((c) => c.name);
let answer: (after: string | null) => Response | Promise<Response>;
let requests: string[];
let log: ReturnType<typeof mock.method<Console, 'error'>>;

beforeEach(() => {
  mock.restoreAll();
  log = mock.method(console, 'error', () => {});
  requests = [];
  for (const name of ['contacts.json', 'review-import.json', 'thumbtack.json', 'thumbtack-staging.json']) rmSync(file(name), { force: true });
  writeFileSync(file('jobber-tokens.json'), JSON.stringify({ access: 'a', refresh: 'r', expiresAt: Date.now() + 3600_000 }));
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://api.getjobber.com/api/graphql');
    const { query, variables } = JSON.parse(String(init!.body));
    assert.match(query, /^query /);
    requests.push(query);
    return answer(variables.after);
  };
});

test('every page is read, and the result is remembered', async () => {
  answer = (after) => (after ? list([job(client(2, 'Robin Other', '2125550102'), '2026-10-01')]) : list([job(client(1, 'Alex Sample', '2125550101')), job(client(2, 'Robin Other', '2125550102'))], 'more'));
  await importReviews();
  assert.deepEqual(contacts().map((c) => [c.id, c.name]), [['jobber-1', 'Alex Sample']]);
  const first = await readCheck();
  assert.deepEqual([first?.added, first?.closed], [1, 3]);
  assert.deepEqual(first?.last, { at: first!.checkedAt, added: 1 });
  await importReviews();
  assert.equal(contacts().length, 1);
  const second = await readCheck();
  assert.deepEqual([second?.added, second?.last], [0, { at: first!.checkedAt, added: 1 }]);
});

test('when the second page fails nobody is added', async () => {
  answer = () => list([]);
  await importReviews();
  const { checkedAt } = (await readCheck())!;
  answer = (after) => (after ? Response.json({ errors: [{ message: 'Alex Sample', extensions: { code: 'THROTTLED' } }] }) : list([job(client(1, 'Alex Sample', '2125550101'))], 'more'));
  await importReviews();
  assert.deepEqual(names(), []);
  const check = (await readCheck())!;
  assert.deepEqual([check.checkedAt, check.error], [checkedAt, 'Jobber просит подождать. Попробуйте через минуту']);
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map((c) => c.arguments)), /Alex/);
  answer = () => list([]);
  await importReviews();
  assert.equal((await readCheck())!.error, undefined);
});

test('a page without a new cursor is an error, not the end or a loop', async () => {
  const more = (endCursor: string | null) => Response.json({ data: { list: { nodes: [job(client(1, 'Alex Sample', '2125550101'))], pageInfo: { hasNextPage: true, endCursor } } } });
  for (const [cursor, asked] of [[null, 1], ['', 1], ['same', 2]] as const) {
    requests = [];
    answer = () => more(cursor);
    await importReviews();
    assert.deepEqual([names(), requests.length, (await readCheck())!.error], [[], asked, 'Jobber прислал список не полностью']);
  }
});

test('the line never breaks the page', async () => {
  assert.equal(await checkLine(), '');
  writeFileSync(file('review-import.json'), '{broken');
  assert.equal(await checkLine(), '');
  writeFileSync(file('review-import.json'), '{"checkedAt":"never"}');
  assert.equal(await checkLine(), '');
  rmSync(file('review-import.json'));
  writeFileSync(file('jobber-tokens.json'), '{broken');
  assert.equal(await checkLine(), '');
  assert.deepEqual(log.mock.calls.map((c) => c.arguments[1]), ['SyntaxError', 'RangeError', 'SyntaxError']);
  rmSync(file('jobber-tokens.json'));
  assert.equal(await checkLine(), null);
});

test('only the number of refused entries is logged', async () => {
  answer = () => list([job(client(1, ' ', '2125550101'))]);
  await importReviews();
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['Review list: 1 refused']]);
});

test('two runs at once are one', async () => {
  answer = () => list([job(client(1, 'Alex Sample', '2125550101'))]);
  await Promise.all([importReviews(), importReviews()]);
  assert.deepEqual([names(), requests.length], [['Alex Sample'], 1]);
});

test('a client added by hand during a run is not doubled, and nothing of theirs changes', async () => {
  const mine = { name: 'Alex S', phone: '2125550101', chatUrl: '', job: '', date: '', message: 'Mine', note: '', status: 'skipped' as const };
  let saved: unknown;
  answer = async () => {
    saved = await addContact(mine);
    return list([job(client(1, 'Alex Sample', '2125550101')), job(client(2, 'Robin Other', '2125550102'))]);
  };
  await importReviews();
  assert.deepEqual(names().sort(), ['Alex S', 'Robin Other']);
  assert.deepEqual(contacts().find((c) => c.name === 'Alex S'), saved);
});

test('the number of a stored lead is Thumbtack’s', async () => {
  writeFileSync(file('thumbtack.json'), JSON.stringify({ leads: [{ id: '1', phone: '+1 (347) 555-0101' }], reviews: [], lastEventAt: '' }));
  answer = () => list([job(client(1, 'Alex Sample', '3475550101'))]);
  await importReviews();
  assert.deepEqual(contacts().map((c) => c as object), [{ ...contacts()[0], phone: '', status: 'check', note: 'В Jobber нет номера клиента, только номер Thumbtack.' }]);
});

test('without a sign-in Jobber is not asked', async () => {
  rmSync(file('jobber-tokens.json'));
  await importReviews();
  assert.deepEqual([requests.length, await readCheck()], [0, null]);
});

test('a damaged list is left alone and nothing is thrown', async () => {
  writeFileSync(file('contacts.json'), '{broken');
  answer = () => list([job(client(1, 'Alex Sample', '2125550101'))]);
  await importReviews();
  assert.equal(readFileSync(file('contacts.json'), 'utf8'), '{broken');
  assert.equal((await readCheck())!.error, 'Ошибка на сайте');
});

test('the first check is a minute after the start, then every hour', () => {
  const wait = mock.method(globalThis, 'setTimeout', () => 0 as never);
  const repeat = mock.method(globalThis, 'setInterval', () => 0 as never);
  startReviewImport();
  assert.deepEqual([wait.mock.calls.map((c) => c.arguments[1]), repeat.mock.calls.map((c) => c.arguments[1])], [[60_000], [3600_000]]);
});
