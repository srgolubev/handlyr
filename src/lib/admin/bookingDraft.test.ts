import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';
import { DEFAULT_MODEL } from './aiModels';
import type { BookingForm } from './bookingForm';
import type { Booking, Lead, Message } from './leads';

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
  messages: [message('business', 'Tuesday at 10 AM? Or call (212) 555-0166'), message('customer', "Yes. It's 5 Example St, apt 2. Late night note", '2026-12-26T03:30:00.000Z')],
};
const NOTHING = { name: '', phone: '', street: '', apt: '', city: '', state: '', zip: '', start: '', title: '', notes: '', minutes: 0, hours: 0 };
const SAID = { ...NOTHING, street: '5 Example St', apt: '2', start: '2026-12-29T10:00', title: 'Install two shelves', notes: 'Agreed on $85', hours: 3 };

const product = (name: string, defaultUnitCost: number, extra: object = {}) => ({ name, description: null, category: 'SERVICE', defaultUnitCost, taxable: true, visible: true, ...extra });
/** The usual service, at the price of the catalog and not of the code. */
const LINE = { name: 'General Handyman Labor', description: 'By the hour', category: 'SERVICE', taxable: true, price: '75', quantity: '1' };
let catalog: object[] | null;

let answer: object;
let visits: object[] | null;
/** One item is one page. */
let requests: object[][] | null;
/** What the search by name brings. */
let found: object[] | null;
let moreFound: boolean;
let minutes: number;
let question: { system: string; text: string } | undefined;
let queries: { query: string; variables: { after?: string | null; name?: string } }[];
let routes: { origin: { address: string }; destination: { address: string } }[];
let log: ReturnType<typeof mock.method<Console, 'error'>>;

const address = (street1: string | null, street2: string | null = null, postalCode = '11201', city = 'Testville', province = 'NY') => ({ street1, street2, city, province, postalCode });
const card = (id: string, name: string, phone: string, addresses: object[] = [], hasNextPage = false) => ({
  id, name, phones: [{ number: '', normalizedPhoneNumber: phone }], clientProperties: { nodes: addresses.map((a) => ({ address: a })), pageInfo: { hasNextPage } },
});
const node = (id: string, createdAt: string, phone = '+12125550199', addresses: object[] = []) =>
  ({ id, title: 'Shelves', createdAt, client: card(`client-${id}`, 'Robin Other', phone, addresses) });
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
  [found, moreFound] = [[], false];
  catalog = [product('TV mounting', 120), product('General Handyman Labor', 75, { description: 'By the hour' }), product('Old', 1, { visible: false }), product('Bottle', 11.98, { category: 'PRODUCT', taxable: null })];
  writeFileSync(path.join(dir, 'jobber-tokens.json'), JSON.stringify({ access: 'access', refresh: 'refresh', expiresAt: Date.parse('2100-01-01') }));
  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = JSON.parse(String(init.body));
    if (url.startsWith('https://api.getjobber.com/')) {
      assert.match(body.query, /^query /); // the form never changes anything
      queries.push(body);
      if (body.query.includes('products(')) return catalog ? Response.json({ data: { products: { nodes: catalog } } }) : new Response('', { status: 503 });
      if (body.query.includes('searchTerm')) {
        return found ? Response.json({ data: { clients: { nodes: found, pageInfo: { hasNextPage: moreFound } } } }) : new Response('', { status: 503 });
      }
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
    name: 'Alex Sample', phone: '', street: '5 Example St', apt: '2', city: 'Testville', state: 'NY', zip: '11201',
    start: '2026-12-29T10:00', end: '2026-12-29T12:00', title: 'Install two shelves', lines: [{ ...LINE, quantity: '3' }], notes: 'Agreed on $85', requestId: '', clientId: '',
    message: 'Your appointment is confirmed.\n\nDate: Tuesday, December 29\nTime: 10 AM\nAddress: 5 Example St, 2, Testville, NY 11201',
  });
  assert.deepEqual([warning, problems, duration], ['', [], 120]);
});

test('what nobody said stays empty', async () => {
  answer = NOTHING;
  const { form } = await draft({ ...lead, name: 'Без имени', phone: '', address: '', category: '' });
  const { minutes: none, hours, ...empty } = NOTHING;
  assert.deepEqual([none, hours], [0, 0]);
  assert.deepEqual(form, { ...empty, lines: [], end: '', requestId: '', clientId: '', message: '' });
  assert.ok(!queries.some((q) => q.query.includes('searchTerm'))); // there is no name to look for
});

test('only a real number from the chat is the phone, never the one from Thumbtack', async () => {
  answer = { ...SAID, phone: '+1 212 555 0142' };
  const wrote = 'Apt 2, call me: 212.555-0142';
  for (const said of [{ messages: [...lead.messages, message('customer', wrote)] }, { description: wrote }, { details: [{ question: 'Phone?', answer: wrote }] }]) {
    const got = await draft({ ...lead, ...said });
    assert.deepEqual([got.form.phone, got.said?.phone], ['(212) 555-0142', '(212) 555-0142']);
  }
  assert.equal((await draft()).form.phone, ''); // the AI made it up
  assert.equal((await draft({ ...lead, messages: [message('customer', 'Units 2125 and 55, 50142 sq ft')] })).form.phone, '');
  for (const phone of ['in my profile', '212 555 0166']) { // that one is the business's own
    answer = { ...SAID, phone };
    assert.equal((await draft()).form.phone, '');
  }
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

test('the AI gets New York times and the address, but no phone or prices of Thumbtack', async () => {
  await draft();
  assert.match(question!.text, /It is Saturday, December 26, 2026/);
  assert.match(question!.text, /Friday, December 25, 2026 at 10:30.PM/); // when the message was sent
  assert.match(question!.text, /Wednesday, December 30, 2026 at 10:00.AM/); // the time asked for
  assert.doesNotMatch(question!.text, /555-0101/);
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
  assert.deepEqual(got.requests[0], {
    id: 'near', clientId: 'client-near', name: 'Robin Other', phones: ['+12125550101'], own: [], places: [], more: false, title: 'Shelves', createdAt: '2026-12-26T15:01:00Z',
  });
  const asked = queries.filter((q) => q.query.includes('requests('));
  assert.equal(asked.length, 2);
  // Both ends: for a lead of last spring everything since then would be too much.
  assert.match(asked[0].query, /createdAt: \{ after: "2026-12-19T15:00:00.000Z", before: "2027-01-02T15:00:00.000Z" \}/);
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

const form = { ...NOTHING, lines: [], street: '5 Example St', city: 'Testville', state: 'NY', zip: '11201', start: '2026-12-29T10:00', end: '2026-12-29T12:00', requestId: '', clientId: '', message: '' } as BookingForm;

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

const HOME = address('5 Example Street', 'Apt 2');
const WORK = address('7 Other St', null, '11205');
const NO_ADDRESS = { ...lead, address: '' };
const choice = ({ form: f }: { form: BookingForm }) => [f.requestId, f.clientId];
const addressIn = ({ form: { street, apt, city, state, zip } }: { form: BookingForm }) => [street, apt, city, state, zip];

test('the length of the visit is estimated, within reason', async () => {
  for (const [said, length] of [[45, 60], [30, 30], [470, 480], ['90', 90], [0, 120], [20, 120], [481, 120], ['', 120], ['long', 120], [null, 120]] as const) {
    answer = { ...SAID, minutes: said };
    const { duration, estimated, form: f } = await draft();
    assert.deepEqual([duration, estimated], [length, length !== 120], String(said));
    assert.equal(Date.parse(`${f.end}Z`) - Date.parse(`${f.start}Z`), length * 60_000);
  }
  assert.match(question!.system, /minutes: /);
});

test('the hours are the ones from the chat, only for the handyman', async () => {
  const hours = async (said: unknown, l = lead) => { answer = { ...SAID, hours: said }; return (await draft(l)).form.lines.map((x) => x.quantity).join(); };
  for (const [said, is] of [[2, '2'], [1.5, '1.5'], ['3', '3'], [1.6, '1.5'], [0, ''], [-1, ''], [40, ''], ['many', ''], [null, '']] as const) assert.equal(await hours(said), is, String(said));
  assert.equal(await hours(2, { ...lead, business: 'Computer Solutions' }), '');
  assert.equal(await hours(2, { ...lead, messages: lead.messages.filter((m) => m.from === 'customer') }), '');
  assert.match(question!.system, /hours: /);
});

test('the services come from the catalog, the usual one first', async () => {
  const got = await draft();
  assert.deepEqual(got.services.map((s) => [s.name, s.price, s.category, s.taxable]), [
    ['General Handyman Labor', 75, 'SERVICE', true], ['Bottle', 11.98, 'PRODUCT', false], ['TV mounting', 120, 'SERVICE', true],
  ]);
  assert.equal(got.noCatalog, false);
});

test('without the catalog there is still the usual service, and the form opens', async () => {
  catalog = null;
  const got = await draft();
  assert.deepEqual([got.services.map((s) => s.name), got.noCatalog, got.problems], [['General Handyman Labor'], true, []]);
  assert.deepEqual([got.form.lines[0].price, got.form.lines[0].quantity], ['69', '3']);
});

test('the only client with the full name is chosen, and gives the address and phone', async () => {
  answer = { ...SAID, street: '', apt: '' };
  found = [card('c1', ' alex  SAMPLE ', '+12125550177', [HOME]), card('c2', 'Alex Samples', '+12125550178', [WORK])];
  const got = await draft(NO_ADDRESS);
  assert.deepEqual(choice(got), ['', 'c1']);
  assert.deepEqual(addressIn(got), ['5 Example Street', 'Apt 2', 'Testville', 'NY', '11201']);
  assert.equal(got.form.phone, '(212) 555-0177');
  assert.deepEqual(got.clients.map((c) => c.id), ['c1']);
  assert.equal(got.said?.street, '');
  assert.deepEqual(got.problems, []);
  const asked = queries.find((q) => q.query.includes('searchTerm'))!;
  assert.equal(asked.variables.name, 'Alex Sample');
  assert.doesNotMatch(asked.query, /Sample/);
});

test('namesakes, or a bare first name, are for the owner to choose', async () => {
  found = [card('c1', 'Alex Sample', '+12125550177', [HOME]), card('c2', 'Alex Sample', '+12125550178', [WORK])];
  const got = await draft();
  assert.deepEqual(choice(got), [null, '']);
  assert.equal(got.clients.length, 2);
  found = [card('c1', 'Alex', '+12125550177', [HOME])];
  assert.deepEqual(choice(await draft({ ...lead, name: 'Alex' })), [null, '']);
});

test("this lead's own request goes first, and a namesake is mentioned", async () => {
  requests = [[node('near', '2026-12-26T15:01:00Z', '+12125550101', [HOME])]];
  const own = card('client-near', 'Alex Sample', '+12125550101', [HOME]);
  found = [own];
  const alone = await draft();
  assert.deepEqual([choice(alone), alone.namesake, alone.clients], [['near', ''], false, []]);
  found = [own, card('c2', 'Alex Sample', '+12125550178', [WORK])];
  const got = await draft();
  assert.deepEqual([choice(got), got.namesake, got.clients.map((c) => c.id)], [['near', ''], true, ['c2']]);
});

test('when the search by name fails, or is cut short, nobody becomes a new client', async () => {
  found = null;
  const failed = await draft();
  assert.deepEqual([choice(failed), failed.clients], [[null, ''], []]);
  assert.match(failed.problems[0], /^Клиенты Jobber не загрузились/);
  assert.equal(failed.form.street, '5 Example St');
  for (const nodes of [[], [card('c1', 'Alex Sample', '+12125550177')]]) {
    [found, moreFound] = [nodes, true];
    const cut = await draft();
    assert.deepEqual([choice(cut), cut.clients.length, cut.problems.length], [[null, ''], nodes.length, 1]);
  }
  requests = [[node('near', '2026-12-26T15:01:00Z', '+12125550101')]];
  found = null;
  assert.deepEqual(choice(await draft()), ['near', '']); // the request is clear without it
});

test('an address from the chat stays, and is completed from the card when they agree', async () => {
  requests = [[node('near', '2026-12-26T15:01:00Z', '+12125550101', [address('5 Example Street Apt 2', 'Testville', '11201', 'Testville', 'New York')])]];
  answer = { ...SAID, apt: '' };
  assert.deepEqual(addressIn(await draft(NO_ADDRESS)), ['5 Example St', 'Apt 2', 'Testville', 'NY', '11201']);
  answer = { ...SAID, street: '9 Sample Ave', apt: '' };
  const moved = await draft(NO_ADDRESS);
  assert.deepEqual(addressIn(moved), ['9 Sample Ave', '', '', '', '']);
  assert.deepEqual(moved.requests[0].places, [{ street: '5 Example Street', apt: 'Apt 2', city: 'Testville', state: 'NY', zip: '11201' }]);
});

test('of several addresses none is chosen, the same one twice is one', async () => {
  answer = { ...SAID, street: '', apt: '' };
  found = [card('c1', 'Alex Sample', '+12125550177', [HOME, WORK])];
  const got = await draft(NO_ADDRESS);
  assert.deepEqual([addressIn(got), got.clients[0].places.length], [['', '', '', '', ''], 2]);
  found = [card('c1', 'Alex Sample', '+12125550177', [HOME, address('5 Example St', '#2'), address(null)])];
  assert.equal((await draft(NO_ADDRESS)).form.street, '5 Example Street');
});

test('a booking saved before clients could be chosen still opens', async () => {
  const { clientId, ...old } = form;
  assert.equal(clientId, '');
  const got = await draft({ ...lead, booking: { at: lead.createdAt, form: { ...old, end: '2026-12-29T11:00' } as BookingForm } });
  assert.deepEqual(choice(got), ['', '']);
  assert.deepEqual([got.said, got.duration, got.estimated], [null, 60, false]); // a moved start keeps the length
});

test('a client without a request is chosen only when it is sure that this lead has none', async () => {
  found = [card('c1', 'Alex Sample', '+12125550177', [HOME])];
  assert.deepEqual(choice(await draft()), ['', 'c1']);
  requests = [[node('stranger', '2026-12-26T15:01:00Z')]];
  assert.deepEqual(choice(await draft()), ['', 'c1']); // nobody's request but theirs
  requests = [[node('a', '2026-12-26T15:01:00Z', '+12125550101'), node('b', '2026-12-25T15:01:00Z', '+12125550101')]];
  assert.deepEqual(choice(await draft()), [null, '']); // two may be this lead's
  requests = null;
  assert.deepEqual(choice(await draft()), [null, '']);
});

test("a number that Thumbtack gave for another lead isn't offered as the customer's own", async () => {
  writeFileSync(path.join(dir, 'thumbtack.json'), JSON.stringify({ leads: [lead, { ...lead, id: '2', phone: '(212) 555-0177' }], reviews: [], lastEventAt: '' }));
  found = [card('c1', 'Alex Sample', '+12125550177', [HOME])];
  const got = await draft().finally(() => rmSync(path.join(dir, 'thumbtack.json')));
  assert.deepEqual([got.form.phone, got.clients[0].own, got.clients[0].phones], ['', [], ['+12125550177']]);
});

test('whether the AI has read the chat is known', async () => {
  assert.equal((await draft()).said?.chatRead, true);
  answer = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => (String(input instanceof Request ? input.url : input).includes('anthropic') ? new Response('{}', { status: 400 }) : real(input, init));
  const { said } = await draft();
  assert.deepEqual([said?.chatRead, said?.zip], [false, '11201']);
});

test('a reopened booking knows what the chat said', async () => {
  const said = { street: '', apt: '', city: '', state: '', zip: '', phone: '', chatRead: true };
  found = [card('c1', 'Alex Sample', '+12125550177', [HOME, WORK])];
  const saved = { ...form, name: 'Alex Sample', clientId: 'c1', phone: '2125550177' };
  const got = await draft({ ...lead, booking: { at: lead.createdAt, form: saved, said } });
  assert.deepEqual(got.said, said);
  assert.deepEqual(got.form, { ...saved, phone: '(212) 555-0177' });
  assert.equal(got.clients[0].places.length, 2);
});

test("Thumbtack's number in a booking from before this change is left out, unless it can't change any more", async () => {
  const phone = '2125550101';
  const saved = { ...form, name: 'Alex Sample', phone };
  const open = async (booking: Partial<Booking>) => (await draft({ ...lead, booking: { at: lead.createdAt, form: saved, ...booking } })).form.phone;
  assert.equal(await open({ form: { ...saved, requestId: 'near' }, clientId: 'c1' }), '');
  assert.equal(await open({}), '');
  for (const fixed of [{ clientId: 'c1' }, { pending: 'client' as const }, { jobId: 'job' }, { visitId: 'visit' }]) assert.equal(await open(fixed), '(212) 555-0101');
  assert.equal(await open({ form: { ...saved, phone: '2125550142' } }), '(212) 555-0142');
  // Since then it's in the form only when the customer wrote it.
  assert.equal(await open({ said: { street: '', apt: '', city: '', state: '', zip: '', phone, chatRead: true } }), '(212) 555-0101');
});
