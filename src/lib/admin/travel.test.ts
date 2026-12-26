import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';
import type { Busy } from './slots';

const dir = mkdtempSync(path.join(tmpdir(), 'travel-'));
process.env.ADMIN_DATA_DIR = dir;

let drivesFor: typeof import('./travel').drivesFor;
before(async () => ({ drivesFor } = await import('./travel')));
after(() => rmSync(dir, { recursive: true, force: true }));

const HOUR = 3600_000;
const now = Date.parse('2026-12-26T12:00:00-05:00');
const file = path.join(dir, 'travel-usage.json');
const used = () => JSON.parse(readFileSync(file, 'utf8')) as { month: string; requests: number };
const use = (requests: number, month = '2026-12') => writeFileSync(file, JSON.stringify({ month, requests }));

interface Sent { url: string; init: RequestInit; body: Record<string, unknown> }
let sent: Sent[];
let google: (request: Sent) => Response | Promise<Response>;
let log: ReturnType<typeof mock.method<Console, 'error'>>;
const answer = (duration: string) => Response.json({ routes: [{ duration }] });

// Answers are cached for the life of the process, so each test uses its own addresses.
let count = 0;
const address = () => `${++count} Example St, Testville, NY`;
const visit = (inHours = 24, place = address()): Busy =>
  ({ start: now + inHours * HOUR, end: now + (inHours + 2) * HOUR, place });

beforeEach(() => {
  process.env.GOOGLE_ROUTES_API_KEY = 'test-key';
  rmSync(file, { force: true });
  sent = [];
  google = () => answer('2430s');
  globalThis.fetch = async (url, init = {}) => {
    const request = { url: String(url), init, body: JSON.parse(String(init.body)) as Record<string, unknown> };
    sent.push(request);
    return google(request);
  };
  mock.restoreAll();
  log = mock.method(console, 'error', () => {});
});

test('asks for bad-traffic driving time in both directions, rounded up', async () => {
  const v = visit();
  const lead = address();
  google = (r) => answer(r.body.origin && (r.body.origin as { address: string }).address === lead ? '1200.5s' : '2430s');
  const drive = await drivesFor([v], lead, 60, now);
  assert.equal(drive(v, 'from'), 41);
  assert.equal(drive(v, 'to'), 21);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].url, 'https://routes.googleapis.com/directions/v2:computeRoutes');
  assert.equal(sent[0].init.method, 'POST');
  const headers = new Headers(sent[0].init.headers);
  assert.equal(headers.get('x-goog-api-key'), 'test-key');
  assert.equal(headers.get('x-goog-fieldmask'), 'routes.duration,fallbackInfo');
  assert.equal(headers.get('content-type'), 'application/json');
  const common = { travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE_OPTIMAL', trafficModel: 'PESSIMISTIC' };
  assert.deepEqual(sent.map((r) => r.body), [
    { origin: { address: v.place }, destination: { address: lead }, departureTime: new Date(v.end).toISOString(), ...common },
    { origin: { address: lead }, destination: { address: v.place }, departureTime: new Date(v.start - HOUR).toISOString(), ...common },
  ]);
});

test('a departure already past leaves now', async () => {
  const running: Busy = { start: now - 2 * HOUR, end: now - HOUR / 2, place: address() }; // ended today
  await drivesFor([running], address(), 60, now);
  const soon = new Date(now + 60_000).toISOString();
  assert.deepEqual(sent.map((r) => r.body.departureTime), [soon, soon]);
});

test('a bare ZIP code is sent as a US one', async () => {
  await drivesFor([visit(24, ' 11201 ')], '11375-1234', 60, now);
  assert.deepEqual(sent[0].body.origin, { address: '11201, USA' });
  assert.deepEqual(sent[0].body.destination, { address: '11375-1234, USA' });
});

test('without a place or a key nothing is asked', async () => {
  const nowhere = visit(24, '');
  const v = visit();
  assert.equal((await drivesFor([nowhere], address(), 60, now))(nowhere, 'to'), 60);
  assert.equal((await drivesFor([v], '  ', 60, now))(v, 'to'), 60);
  delete process.env.GOOGLE_ROUTES_API_KEY;
  assert.equal((await drivesFor([v], address(), 45, now))(v, 'from'), 45);
  assert.equal(sent.length, 0);
});

test('only visits that can matter are asked about', async () => {
  const far = visit(8 * 24);
  const yesterday = visit(-24);
  const allDay: Busy = { ...visit(), allDay: true };
  const drive = await drivesFor([far, yesterday, allDay], address(), 60, now);
  assert.equal(drive(far, 'to'), 60);
  assert.equal(sent.length, 0);
  await drivesFor([visit(7 * 24), visit(-5)], address(), 60, now);
  assert.equal(sent.length, 4);
});

test('a refusal, no route or an unreadable duration count as unknown', async () => {
  const lead = address();
  const bad = [
    () => new Response('{"error":{"message":"private detail"}}', { status: 403 }),
    () => Response.json({}),
    () => Response.json({ routes: [{}] }),
    () => answer('soon'),
    () => answer(`${'9'.repeat(400)}s`),
    () => new Response('not json'),
    () => Promise.reject(new TypeError(`failed for ${lead}`)),
  ];
  for (const reply of bad) {
    google = reply;
    const v = visit();
    const drive = await drivesFor([v], lead, 60, now);
    assert.equal(drive(v, 'to'), 60);
    assert.equal(drive(v, 'from'), 60);
  }
  assert.deepEqual(log.mock.calls[0].arguments, ['Google Routes:', 403]);
  assert.ok(!JSON.stringify(log.mock.calls.map((c) => c.arguments)).includes('Example'));
});

test('a damaged usage file means unknown and no requests', async () => {
  writeFileSync(file, 'not json');
  const v = visit();
  assert.equal((await drivesFor([v], address(), 60, now))(v, 'to'), 60);
  assert.equal(sent.length, 0);
});

test('all answers together wait 3 seconds, and late ones stay unknown', async () => {
  const quick = visit();
  const slow = visit(48);
  let release = () => {};
  google = (r) => {
    if (!JSON.stringify(r.body).includes(slow.place!)) return answer('600s');
    return new Promise((done) => {
      const alive = setTimeout(() => {}, 10_000);
      release = () => { clearTimeout(alive); done(answer('600s')); };
    });
  };
  const started = Date.now();
  const drive = await drivesFor([slow, quick], address(), 60, now);
  const took = Date.now() - started;
  assert.ok(took >= 2900 && took < 4000, `took ${took} ms`);
  assert.equal(drive(quick, 'to'), 10);
  assert.equal(drive(slow, 'to'), 60);
  release();
  await new Promise((done) => setImmediate(done));
  assert.equal(drive(slow, 'to'), 60);
});

test('a good answer is kept for a day, by places and departure hour', async () => {
  const v = visit(72);
  const lead = address();
  await drivesFor([v], lead, 60, now);
  sent = [];
  const same = { ...v };
  assert.equal((await drivesFor([same], lead, 60, now + HOUR))(same, 'to'), 41);
  assert.equal(sent.length, 0);
  const later = { ...v, start: v.start + HOUR, end: v.end + HOUR };
  await drivesFor([later], lead, 60, now);
  assert.equal(sent.length, 2);
  sent = [];
  await drivesFor([v], lead, 60, now + 25 * HOUR);
  assert.equal(sent.length, 2);
});

test('a failed answer is asked again, and one trip is asked once', async () => {
  const v = visit();
  const twin = { ...v };
  const lead = address();
  google = () => Response.json({}, { status: 500 });
  await drivesFor([v], lead, 60, now);
  sent = [];
  google = () => answer('60s');
  const drive = await drivesFor([v, twin], lead, 60, now);
  assert.equal(sent.length, 2);
  assert.equal(drive(v, 'to'), 1);
  assert.equal(drive(twin, 'to'), 1);
});

test('requests are counted by the New York month', async () => {
  use(100, '2026-11');
  await drivesFor([visit()], address(), 60, Date.parse('2026-12-01T04:30:00Z')); // still November there
  assert.equal(used().month, '2026-11');
  await drivesFor([visit()], address(), 60, now);
  assert.deepEqual(used(), { month: '2026-12', requests: 2 });
});

test('no more than 4500 requests a month, also when asked at once', async () => {
  use(4498);
  const a = visit();
  const b = visit();
  const [first, second] = await Promise.all([
    drivesFor([a], address(), 60, now),
    drivesFor([b], address(), 60, now),
  ]);
  assert.equal(sent.length, 2);
  assert.equal(used().requests, 4500);
  assert.deepEqual([first(a, 'from'), first(a, 'to'), second(b, 'from'), second(b, 'to')], [41, 41, 60, 60]);
  sent = [];
  await drivesFor([visit()], address(), 60, now);
  assert.equal(sent.length, 0);
});

test('the cache holds a limited number of answers', async () => {
  const lead = address();
  const many = Array.from({ length: 251 }, () => visit()); // 502 trips
  await drivesFor(many, lead, 60, now);
  sent = [];
  await drivesFor([many[250]], lead, 60, now);
  assert.equal(sent.length, 0);
  await drivesFor([many[0]], lead, 60, now);
  assert.equal(sent.length, 2);
});

test('a fallback route counts as unknown and is asked again', async () => {
  const v = visit();
  const lead = address();
  google = () => Response.json({
    routes: [{ duration: '600s' }],
    fallbackInfo: { routingMode: 'FALLBACK_TRAFFIC_UNAWARE', reason: 'SERVER_ERROR' },
  });
  const drive = await drivesFor([v], lead, 60, now);
  assert.equal(drive(v, 'to'), 60);
  assert.equal(drive(v, 'from'), 60);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), Array(2).fill(['Google Routes: fallback route ignored']));
  sent = [];
  google = () => answer('600s');
  assert.equal((await drivesFor([v], lead, 60, now))(v, 'to'), 10);
  assert.equal(sent.length, 2);
});

test('within one ZIP code the drive is unknown', async () => {
  const same = visit(24, '11375');
  const plusFour = visit(48, '11375-1234');
  const drive = await drivesFor([same, plusFour], ' 11375 ', 60, now);
  assert.equal(drive(same, 'to'), 60);
  assert.equal(drive(plusFour, 'from'), 60);
  assert.equal(sent.length, 0);
});

test('every loaded copy of the module shares the cache', async () => {
  const v = visit();
  const lead = address();
  await drivesFor([v], lead, 60, now);
  sent = [];
  delete require.cache[require.resolve('./travel')];
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- import() would hand back the first copy
  const copy = require('./travel') as typeof import('./travel');
  assert.notEqual(copy.drivesFor, drivesFor);
  assert.equal((await copy.drivesFor([v], lead, 60, now))(v, 'to'), 41);
  assert.equal(sent.length, 0);
});
