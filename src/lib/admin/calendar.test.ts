import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';
import type { Lead } from './leads';
import { nyDate, type Slot } from './slots';

const dir = mkdtempSync(path.join(tmpdir(), 'calendar-'));
Object.assign(process.env, {
  ADMIN_DATA_DIR: dir, JOBBER_CLIENT_ID: 'test-id', JOBBER_CLIENT_SECRET: 'test-secret', JOBBER_API_VERSION: '2000-01-01',
  GOOGLE_ROUTES_API_KEY: 'test-key',
});

let readBusy: typeof import('./calendar').readBusy;
let placeOf: typeof import('./calendar').placeOf;
let freeTimes: typeof import('./calendar').freeTimes;
before(async () => ({ readBusy, placeOf, freeTimes } = await import('./calendar')));
after(() => rmSync(dir, { recursive: true, force: true }));

const tokens = path.join(dir, 'jobber-tokens.json');
/** A Saturday noon in New York. */
const NOW = Date.parse('2026-12-26T12:00:00-05:00');
const from = Date.parse('2026-12-26T00:00:00-05:00');
const to = Date.parse('2027-01-10T00:00:00-05:00');

interface Asked { query: string; variables: { after?: string | null } }
let asked: Asked[];
let routes: Record<string, unknown>[];
let jobberAnswer: (asked: Asked, init: RequestInit) => Response | Promise<Response>;
let googleDuration: string;
let log: ReturnType<typeof mock.method<Console, 'error'>>;

const page = (nodes: object[], next: string | null = null) =>
  Response.json({ data: { scheduledItems: { nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } } } });
const calendar = (...nodes: object[]) => { jobberAnswer = () => page(nodes); };

const at = (time: string) => new Date(`${time}-05:00`).toISOString();
const item = (type: string, start: string, end: string, extra: object = {}) =>
  ({ __typename: type, startAt: at(start), endAt: at(end), ...extra });
const property = (street1: string, postalCode = '11201') =>
  ({ address: { street1, city: 'Testville', province: 'NY', postalCode } });
const lead = (address: string) => ({ id: '1', name: 'Sample Person', address }) as Lead;

beforeEach(() => {
  mock.reset();
  log = mock.method(console, 'error', () => {});
  asked = [];
  routes = [];
  googleDuration = '600s';
  calendar();
  writeFileSync(tokens, JSON.stringify({ access: 'access', refresh: 'refresh', expiresAt: Date.parse('2100-01-01') }));
  globalThis.fetch = async (url, init = {}) => {
    const body = JSON.parse(String(init.body));
    if (String(url) === 'https://api.getjobber.com/api/graphql') {
      asked.push(body);
      return jobberAnswer(body, init);
    }
    assert.equal(String(url), 'https://routes.googleapis.com/directions/v2:computeRoutes');
    routes.push(body);
    return Response.json({ routes: [{ duration: googleDuration }] });
  };
});

const stopClock = () => mock.timers.enable({ apis: ['Date'], now: NOW });
/** New York start times of one day, as HH:MM. */
const starts = (slots: Slot[] | null, date: string) => {
  assert.ok(slots);
  return slots.filter((s) => nyDate(s.start) === date)
    .map((s) => new Date(s.start).toLocaleTimeString('en-GB', { timeZone: 'America/New_York' }).slice(0, 5));
};

test('reads every page, and skips items without a start', async () => {
  const visit = item('Visit', '2026-12-29T16:00', '2026-12-29T18:00', { visitProperty: property('1 Example St') });
  jobberAnswer = ({ variables }) => (variables.after
    ? page([item('Task', '2026-12-30T10:00', '2026-12-30T11:00', { property: null })])
    : page([
        visit,
        { __typename: 'Task', startAt: null, endAt: null },
        { ...visit, startAt: null },
        item('Assessment', '2026-12-29T11:00', '2026-12-29T12:00', { property: property('2 Example St') }),
      ], 'next'));
  const busy = await readBusy(from, to);
  assert.deepEqual(busy, [
    { start: Date.parse(visit.startAt), end: Date.parse(visit.endAt), place: '1 Example St, Testville, NY 11201' },
    { start: Date.parse(at('2026-12-29T11:00')), end: Date.parse(at('2026-12-29T12:00')), place: '2 Example St, Testville, NY 11201' },
    { start: Date.parse(at('2026-12-30T10:00')), end: Date.parse(at('2026-12-30T11:00')), place: '' },
  ]);
  assert.deepEqual(asked.map((a) => a.variables), [{ after: null }, { after: 'next' }]);
});

test('asks for the whole range, unassigned items included', async () => {
  await readBusy(from, to);
  const { query } = asked[0];
  assert.match(query, /^query ReadCalendar\b/);
  assert.ok(query.includes(`occursWithin: { startAt: "${new Date(from).toISOString()}", endAt: "${new Date(to).toISOString()}" }`));
  assert.ok(query.includes('includeUnassigned: true'));
  assert.match(query, /__typename startAt endAt allDay\b/);
  // Visit.property is non-null and the others aren't: GraphQL refuses both under one name.
  assert.match(query, /\.\.\. on Visit \{ id visitProperty: property /);
});

test('a place needs a street or a ZIP code', async () => {
  const place = (address: object) => item('Visit', '2026-12-29T10:00', '2026-12-29T11:00', { visitProperty: { address } });
  calendar(
    place({ street1: '1 Example St', city: 'Testville', province: 'NY', postalCode: null }),
    place({ street1: null, city: 'Testville', province: 'NY', postalCode: '11201' }),
    place({ street1: '', city: 'Testville', province: 'NY', postalCode: '' }),
    place({ street1: '1 Example St', city: null, province: 'NY', postalCode: null }),
    place({ street1: '1 Example St', city: ' ', province: null, postalCode: ' 11201 ' }),
    place({ street1: '   ', city: 'Testville', province: 'NY', postalCode: '11201' }),
  );
  // Without a street, the bare ZIP code: travel knows not to ask for a drive within one.
  assert.deepEqual((await readBusy(from, to)).map((b) => b.place), ['1 Example St, Testville, NY', '11201', '', '', '1 Example St, 11201', '11201']);
});

test('reminders are left out, any other type is busy', async () => {
  const day = ['2026-12-29T00:00', '2026-12-29T23:59:59'] as const;
  calendar(
    item('InvoiceReminder', ...day),
    item('QuoteReminder', ...day),
    item('SomethingNew', '2026-12-29T10:00', '2026-12-29T11:00'),
  );
  assert.equal((await readBusy(from, to)).length, 1);
});

test('completed and unassigned items are busy', async () => {
  calendar(
    item('Visit', '2026-12-29T10:00', '2026-12-29T11:00', { isComplete: true }),
    item('Event', '2026-12-29T12:00', '2026-12-29T13:00', { assignedUsers: { nodes: [] } }),
  );
  assert.equal((await readBusy(from, to)).length, 2);
});

test('an item without an end is busy for two hours, or for its day', async () => {
  stopClock();
  calendar(
    { ...item('Visit', '2026-12-29T14:00', '2026-12-29T15:00'), endAt: null },
    { ...item('Task', '2026-12-30T00:00', '2026-12-30T01:00', { allDay: true }), endAt: null },
  );
  const [timed, allDay] = await readBusy(from, to);
  assert.equal(timed.end - timed.start, 2 * 3600_000);
  assert.equal(allDay.allDay, true);
  const slots = await freeTimes(lead('11201'));
  assert.ok(!starts(slots, '2026-12-29').includes('14:00'));
  assert.deepEqual(starts(slots, '2026-12-30'), []);
  assert.equal(starts(slots, '2026-12-31')[0], '09:00');
});

test('an item that ends before it starts ends at its start', async () => {
  calendar(item('Task', '2026-12-29T12:00', '2026-12-29T11:00'));
  const [busy] = await readBusy(from, to);
  assert.equal(busy.end, busy.start);
});

test('reads from New York midnight today to the end of the horizon', async () => {
  stopClock();
  await freeTimes(lead('11201'));
  assert.ok(asked[0].query.includes('startAt: "2026-12-26T05:00:00.000Z", endAt: "2027-01-10T05:00:00.000Z"'));
});

test('an all-day item blocks only its own New York day, and needs no driving', async () => {
  stopClock();
  calendar(item('Visit', '2026-12-30T00:00', '2026-12-30T23:59:59', { allDay: true, visitProperty: property('3 Example St') }));
  assert.equal((await readBusy(from, to))[0].allDay, true);
  const slots = await freeTimes(lead('11201'));
  assert.deepEqual(starts(slots, '2026-12-30'), []);
  assert.equal(starts(slots, '2026-12-29')[0], '10:00');
  assert.equal(starts(slots, '2026-12-29').at(-1), '16:00');
  assert.equal(starts(slots, '2026-12-31')[0], '09:00');
  assert.equal(routes.length, 0);
});

test('only Jobber says what is all-day, not the times', async () => {
  calendar(
    item('Event', '2026-12-29T00:00', '2026-12-29T23:59:59', { allDay: false }),
    item('Task', '2026-12-30T10:00', '2026-12-30T11:00', { allDay: true }),
  );
  assert.deepEqual((await readBusy(from, to)).map((b) => b.allDay), [undefined, true]);
});

test('Google minutes change the offered times', async () => {
  stopClock();
  googleDuration = '6000s'; // 100 minutes, and 15 to park: the visit before 16:00 must end by 14:05
  calendar(item('Visit', '2026-12-29T16:00', '2026-12-29T18:00', { visitProperty: property('4 Example St') }));
  const slots = await freeTimes(lead('9 Sample Ave, Testville, NY 11375'));
  assert.equal(starts(slots, '2026-12-29').at(-1), '12:00'); // the default hour would allow 12:30
  assert.equal(starts(slots, '2026-12-29')[0], '09:30'); // near Forest Hills by the lead's ZIP
  assert.equal(routes.length, 2);
  assert.deepEqual(routes[0].destination, { address: '9 Sample Ave, Testville, NY 11375' });
});

test('not connected gives null without any request', async () => {
  rmSync(tokens);
  assert.equal(await freeTimes(lead('11201')), null);
  assert.equal(asked.length + routes.length, 0);
  assert.equal(log.mock.callCount(), 0);
});

test('a failure gives null and is logged without details', async () => {
  jobberAnswer = () => Response.json({ errors: [{ message: 'private detail' }] });
  assert.equal(await freeTimes(lead('5 Example St, Testville, NY 11201')), null);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['Jobber API ReadCalendar: 200'], ['Jobber calendar: not read', 'JobberError', 200]]);
});

test('an unexpected error is logged by its class only', async () => {
  jobberAnswer = () => Response.json({ data: { scheduledItems: null } });
  assert.equal(await freeTimes(lead('11201')), null);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['Jobber calendar: not read', 'TypeError']]);
});

test('five pages are read, a sixth gives null', async () => {
  let pages = 5;
  jobberAnswer = () => page([], asked.length < pages ? `page-${asked.length}` : null);
  assert.notEqual(await freeTimes(lead('11201')), null);
  assert.equal(asked.length, 5);
  asked = [];
  pages = 6;
  assert.equal(await freeTimes(lead('11201')), null);
  assert.equal(asked.length, 5);
});

test('all pages together have 3 seconds', async () => {
  jobberAnswer = ({ variables }, init) => new Promise((resolve, reject) => {
    // The first page takes half the budget, the second never comes.
    const timer = variables.after
      ? setTimeout(() => {}, 10_000)
      : setTimeout(() => resolve(page([], 'next')), 1500);
    init.signal!.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal!.reason); });
  });
  const started = Date.now();
  assert.equal(await freeTimes(lead('11201')), null);
  const took = Date.now() - started;
  assert.ok(took >= 2900 && took < 4000, `took ${took} ms`);
  assert.equal(asked.length, 2);
});

test('the place of a lead is its street address, else its ZIP code', () => {
  const cases: [string, string, string][] = [
    ['5 Example St, Apt 2, Testville, NY 11201', '5 Example St, Apt 2, Testville, NY 11201', '11201'],
    ['5 Example St, NY 11201-1234', '5 Example St, NY 11201-1234', '11201'],
    ['Example Plaza, Testville, NY 11201', 'Example Plaza, Testville, NY 11201', '11201'],
    ['5 Example St, Testville, NY', '5 Example St, Testville, NY', ''],
    ['Testville, NY 11201', '11201', '11201'],
    ['NY 11201', '11201', '11201'],
    ['11201', '11201', '11201'],
    ['Testville, NY', '', ''],
    ['', '', ''],
    // A street with neither a city nor a ZIP code could be anywhere.
    ['5 Example St, NY', '', ''],
    ['5 Example St', '', ''],
    ['5 Example St, Apt 2, NY', '', ''],
    ['Apt 2, Testville, NY 11201', '11201', '11201'],
    ['Unit 4B, NY 11201', '11201', '11201'],
    ['#3, Testville, NY 11201', '11201', '11201'],
    ['2nd Floor, Testville, NY 11201', '11201', '11201'],
    ['Floor 2, Testville, NY', '', ''],
    ['3rd and 4th Floor, Testville, NY 11201', '11201', '11201'],
    // The floor may be written into the street line.
    ['5 Example St 2nd Floor, Testville, NY 11201', '5 Example St 2nd Floor, Testville, NY 11201', '11201'],
    ['12-34 Example St 2nd Fl., NY 11201', '12-34 Example St 2nd Fl., NY 11201', '11201'],
    ['5 Unity Rd, Testville, NY 11201', '5 Unity Rd, Testville, NY 11201', '11201'],
  ];
  for (const [address, place, zip] of cases) assert.deepEqual(placeOf(lead(address)), { place, zip }, address);
});
