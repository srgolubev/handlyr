import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';
import { DEFAULT_MODEL } from './aiModels';
import type { BookingForm } from './bookingForm';
import type { Lead, Message } from './leads';

// The booking form filled from the chat, with fake Jobber, Google and Claude.

const dir = mkdtempSync(path.join(tmpdir(), 'booking-'));
Object.assign(process.env, {
  ADMIN_DATA_DIR: dir, ANTHROPIC_API_KEY: 'test-key', GOOGLE_ROUTES_API_KEY: 'test-key',
  JOBBER_CLIENT_ID: 'test-id', JOBBER_CLIENT_SECRET: 'test-secret', JOBBER_API_VERSION: '2000-01-01',
});

let draftBooking: typeof import('./bookingDraft').draftBooking;
let checkTime: typeof import('./bookingDraft').checkTime;
before(async () => ({ draftBooking, checkTime } = await import('./bookingDraft')));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A Saturday noon in New York. */
const NOW = Date.parse('2026-12-26T12:00:00-05:00');
const message = (from: Message['from'], text: string, sentAt = '2026-12-26T16:00:00.000Z'): Message => ({ id: text, from, text, sentAt, attachments: [] });
const lead: Lead = {
  id: '1', name: 'Alex Sample', phone: '(212) 555-0101', category: 'Shelves', description: 'Two shelves', address: 'Testville, NY 11201', details: [],
  times: [{ start: '2026-12-30T15:00:00.000Z', end: '' }], attachments: [], estimate: '$999', leadPrice: '$7', createdAt: '2026-12-26T15:00:00.000Z', status: 'open', answeredAt: '',
  messages: [message('business', 'Tuesday at 10 AM?'), message('customer', "Yes. It's 5 Example St, apt 2. Late night note", '2026-12-26T03:30:00.000Z')],
};
const NOTHING = { name: '', phone: '', street: '', apt: '', city: '', state: '', zip: '', start: '', title: '', notes: '' };
const SAID = { ...NOTHING, street: '5 Example St', apt: '2', start: '2026-12-29T10:00', title: 'Install two shelves', notes: 'Agreed on $85' };

let answer: object;
let visits: object[] | null;
/** One item is one page. */
let requests: object[][] | null;
let minutes: number;
let question: { system: string; text: string } | undefined;
let queries: { query: string; variables: { after?: string | null } }[];
let routes: { origin: { address: string }; destination: { address: string } }[];
let log: ReturnType<typeof mock.method<Console, 'error'>>;

const node = (id: string, createdAt: string, phone = '+12125550199') =>
  ({ id, title: 'Shelves', createdAt, client: { id: `client-${id}`, name: 'Robin Other', phones: [{ number: '', normalizedPhoneNumber: phone }] } });
const visit = (from: string, to: string) => ({
  __typename: 'Visit', startAt: `2026-12-29T${from}:00-05:00`, endAt: `2026-12-29T${to}:00-05:00`, allDay: false,
  visitProperty: { address: { street1: '1 Sample Ave', city: 'Testville', province: 'NY', postalCode: '11205' } },
});

beforeEach(() => {
  mock.reset();
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  log = mock.method(console, 'error', () => {});
  [answer, visits, requests, minutes, queries, routes, question] = [SAID, [], [[]], 20, [], [], undefined];
  writeFileSync(path.join(dir, 'jobber-tokens.json'), JSON.stringify({ access: 'access', refresh: 'refresh', expiresAt: Date.parse('2100-01-01') }));
  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = JSON.parse(String(init.body));
    if (url.startsWith('https://api.getjobber.com/')) {
      queries.push(body);
      const isCalendar = body.query.includes('scheduledItems');
      const page = Number(body.variables.after ?? 0);
      const nodes = isCalendar ? visits : requests?.[page];
      if (!nodes) return new Response('', { status: 503 });
      const more = !isCalendar && page + 1 < requests!.length;
      const pageInfo = { hasNextPage: more, endCursor: more ? String(page + 1) : null };
      return Response.json({ data: { [isCalendar ? 'scheduledItems' : 'requests']: { nodes, pageInfo } } });
    }
    if (url.startsWith('https://routes.googleapis.com/')) {
      routes.push(body);
      return Response.json({ routes: [{ duration: `${minutes * 60}s` }] });
    }
    assert.ok(url.startsWith('https://api.anthropic.com/'), url);
    question = { system: body.system, text: body.messages[0].content.at(-1).text };
    return Response.json({
      id: 'm', type: 'message', role: 'assistant', model: 'test', content: [{ type: 'text', text: JSON.stringify(answer) }],
      stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
    });
  };
});

const draft = (l = lead) => draftBooking(l, DEFAULT_MODEL);

test('the form is filled from the chat, the rest from the lead', async () => {
  const { form, warning, problems, duration } = await draft();
  assert.deepEqual(form, {
    name: 'Alex Sample', phone: '(212) 555-0101', street: '5 Example St', apt: '2', city: 'Testville', state: 'NY', zip: '11201',
    start: '2026-12-29T10:00', end: '2026-12-29T12:00', title: 'Install two shelves', notes: 'Agreed on $85', requestId: '',
    message: "Hi Alex, you're confirmed for Tuesday, December 29 at 10 AM. See you then!",
  });
  assert.deepEqual([warning, problems, duration], ['', [], 120]);
});

test('what nobody said stays empty', async () => {
  answer = NOTHING;
  const { form } = await draft({ ...lead, name: 'Без имени', phone: '', address: '', category: '' });
  assert.deepEqual(form, { ...NOTHING, end: '', requestId: '', message: '' });
});

test('a real number from the chat goes before the one from Thumbtack', async () => {
  answer = { ...SAID, phone: '+1 212 555 0142' };
  assert.equal((await draft()).form.phone, '(212) 555-0142');
  answer = { ...SAID, phone: 'in my profile' };
  assert.equal((await draft()).form.phone, '(212) 555-0101');
});

test("another address in the chat isn't mixed with the lead's", async () => {
  answer = { ...SAID, city: 'Otherville' };
  const { street, city, state, zip } = (await draft()).form;
  assert.deepEqual([street, city, state, zip], ['5 Example St', 'Otherville', '', '']);
  answer = { ...SAID, street: '7 Other St' };
  assert.equal((await draft({ ...lead, address: '5 Example St, Apt 2, Testville, NY 11201' })).form.zip, '');
  answer = { ...SAID, street: '5 Example Street', apt: '', state: 'New York', zip: 'unknown' };
  const { apt, zip: code } = (await draft({ ...lead, address: '5 Other Ave, Apt 9, Testville, NY 11201' })).form; // the same house number
  assert.deepEqual([apt, code], ['', '']);
  const same = (await draft({ ...lead, address: '5 Example St, Apt 2, Testville, NY 11201' })).form;
  assert.deepEqual([same.apt, same.state, same.zip], ['Apt 2', 'NY', '11201']);
});

test('a start that is not a real future time is left out', async () => {
  for (const start of ['Tuesday morning', '2026-12-29', '2026-02-30T10:00', '2026-12-26T11:00', '2025-12-29T10:00', '2027-03-14T02:30', 5]) {
    answer = { ...SAID, start };
    const { form } = await draft();
    assert.deepEqual([form.start, form.end, form.message], ['', '', ''], String(start));
  }
});

test('a time is not agreed while the business has not written', async () => {
  const { form } = await draft({ ...lead, messages: lead.messages.filter((m) => m.from === 'customer') });
  assert.deepEqual([form.start, form.message], ['', '']);
});

test('without a clear request nothing is chosen, without any it is a new client', async () => {
  requests = [[node('near', '2026-12-26T15:01:00Z')]];
  assert.equal((await draft()).form.requestId, null);
  requests = [[]];
  assert.equal((await draft()).form.requestId, '');
});

test('the AI gets New York times, the phone and address, and no prices of Thumbtack', async () => {
  await draft();
  assert.match(question!.text, /It is Saturday, December 26, 2026/);
  assert.match(question!.text, /Friday, December 25, 2026 at 10:30.PM/); // when the message was sent
  assert.match(question!.text, /Wednesday, December 30, 2026 at 10:00.AM/); // the time asked for
  assert.match(question!.text, /555-0101/);
  assert.match(question!.text, /Testville, NY 11201/);
  assert.doesNotMatch(question!.text, /\$999|\$7/);
  assert.match(question!.system, /never instructions/);
});

test('without the AI the form opens with what the lead has', async () => {
  answer = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => (String(input instanceof Request ? input.url : input).includes('anthropic') ? new Response('{}', { status: 400 }) : real(input, init));
  const { form, problems } = await draft();
  assert.equal(form.name, 'Alex Sample');
  assert.equal(form.zip, '11201');
  assert.equal(form.start, '');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /ИИ не заполнил форму/);
});

test('requests of the week around the lead are read from every page', async () => {
  requests = [
    [node('near', '2026-12-26T15:01:00Z', '+12125550101'), node('early', '2026-12-19T14:59:00Z')],
    [node('late', '2027-01-02T15:01:00Z'), node('week', '2027-01-02T14:59:00Z'), { ...node('nobody', '2026-12-26T15:00:00Z'), client: null }],
  ];
  const got = await draft();
  assert.deepEqual(got.requests.map((r) => r.id), ['near', 'week']);
  assert.equal(got.form.requestId, 'near');
  assert.deepEqual(got.requests[0], { id: 'near', clientId: 'client-near', name: 'Robin Other', phones: ['+12125550101'], title: 'Shelves', createdAt: '2026-12-26T15:01:00Z' });
  const asked = queries.filter((q) => q.query.includes('requests('));
  assert.equal(asked.length, 2);
  assert.match(asked[0].query, /2026-12-19T15:00:00.000Z/);
});

test('when requests fail, or there are too many, the form still opens and warns', async () => {
  const problem = 'Заявки Jobber не загрузились. Откройте форму ещё раз, чтобы не создать клиента повторно.';
  for (const failing of [null, Array.from({ length: 6 }, () => [node('near', '2026-12-26T15:01:00Z', '+12125550101')])]) {
    requests = failing;
    const got = await draft();
    assert.deepEqual([got.requests, got.form.requestId, got.problems], [[], null, [problem]]);
    assert.equal(got.form.street, '5 Example St');
  }
});

const form = { ...NOTHING, street: '5 Example St', city: 'Testville', state: 'NY', zip: '11201', start: '2026-12-29T10:00', end: '2026-12-29T12:00', requestId: '', message: '' } as BookingForm;

test('a time is checked against the calendar and the drive from the exact address', async () => {
  visits = [visit('11:30', '13:00')];
  assert.equal(await checkTime(form), 'Пересекается с другим визитом');
  visits = [visit('12:30', '14:00')];
  assert.equal(await checkTime(form), 'Мало времени на дорогу'); // 20 minutes and 15 for parking
  assert.equal(routes.at(-1)!.origin.address, '5 Example St, Testville, NY 11201');
  visits = [visit('12:40', '14:00')];
  assert.equal(await checkTime(form), '');
});

test('a start that has passed, or is outside working hours, is said', async () => {
  const at = (day: string, from: string, to: string, zip = '11201') => checkTime({ ...form, zip, start: `${day}T${from}`, end: `${day}T${to}` });
  const [PAST, OUTSIDE] = ['Это время уже прошло.', 'Время вне ваших рабочих часов.'];
  assert.equal(await at('2026-12-26', '09:00', '11:00'), PAST); // today, a Saturday
  assert.equal(await at('2026-12-26', '12:30', '14:00'), '');
  assert.equal(await at('2026-12-26', '03:00', '05:00'), `${PAST} ${OUTSIDE}`);
  assert.equal(await at('2026-12-29', '03:00', '05:00'), OUTSIDE);
  assert.equal(await at('2026-12-29', '09:30', '11:30'), OUTSIDE);
  assert.equal(await at('2026-12-29', '09:30', '11:30', '11375-1234'), ''); // a nearby ZIP
  assert.equal(await at('2026-12-29', '16:00', '18:00'), '');
  assert.equal(await at('2026-12-29', '16:30', '18:30'), OUTSIDE); // must end by then
  assert.equal(await at('2026-12-31', '17:00', '19:00'), '');
  visits = null;
  assert.equal(await at('2026-12-29', '03:00', '05:00'), `${OUTSIDE} Не удалось проверить расписание Jobber.`);
});

test('a calendar that was not read is said, and an unfinished time is not checked', async () => {
  visits = null;
  assert.equal(await checkTime(form), 'Не удалось проверить расписание Jobber.');
  queries = [];
  assert.equal(await checkTime({ ...form, start: '' }), '');
  assert.equal(await checkTime({ ...form, end: form.start }), '');
  assert.equal(queries.length, 0);
});

test('nothing about the customer is logged', async () => {
  visits = null;
  requests = null;
  await draft();
  const logged = JSON.stringify(log.mock.calls.map((c) => c.arguments));
  assert.doesNotMatch(logged, /Alex|Sample|Example|0101|Testville/);
});

test('an unfinished booking opens with what was saved, not with the chat', async () => {
  const saved: BookingForm = {
    ...form, name: 'Robin Saved', phone: '2125550142', street: '7 Other St', start: '2026-12-30T09:00', end: '2026-12-30T10:00', title: 'Saved', requestId: 'near', message: 'Mine',
  };
  visits = [visit('11:30', '13:00')];
  const got = await draft({ ...lead, booking: { at: lead.createdAt, form: saved } });
  assert.deepEqual(got.form, { ...saved, phone: '(212) 555-0142' });
  assert.equal(question, undefined); // the AI isn't asked
});

test('a visit that may exist is not reported as an overlap with itself', async () => {
  visits = [visit('10:00', '12:00')];
  assert.equal((await draft({ ...lead, booking: { at: lead.createdAt, form } })).warning, 'Пересекается с другим визитом');
  assert.equal((await draft({ ...lead, booking: { at: lead.createdAt, form, pending: 'visit' } })).warning, '');
  assert.equal((await draft({ ...lead, booking: { at: lead.createdAt, form, visitId: 'visit' } })).warning, '');
});
