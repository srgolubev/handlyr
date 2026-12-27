import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';
import { jar } from '../../../scripts/testCookies';
import { confirmation, type BookingForm } from './bookingForm';
import { confirmationProblem, needsReply, type Booking, type Lead, type Message } from './leads';

// The button that schedules a visit, with a fake Jobber that keeps what was created, and a fake Thumbtack.

const dir = mkdtempSync(path.join(tmpdir(), 'book-'));
Object.assign(process.env, {
  ADMIN_DATA_DIR: dir, ADMIN_PASSWORD_HASH: `${'0'.repeat(32)}:${'0'.repeat(128)}`,
  THUMBTACK_CLIENT_ID: 'test-id', THUMBTACK_CLIENT_SECRET: 'test-secret',
  JOBBER_CLIENT_ID: 'test-id', JOBBER_CLIENT_SECRET: 'test-secret', JOBBER_API_VERSION: '2000-01-01',
});

let book: typeof import('./booking').book;
let runAutopilot: typeof import('./autopilot').runAutopilot;
let planReply: typeof import('./autopilot').planReply;
let startSession: typeof import('./auth').startSession;
let POST: typeof import('../../app/api/admin/leads/[id]/booking/route').POST;
before(async () => {
  ({ book } = await import('./booking'));
  ({ runAutopilot, planReply } = await import('./autopilot'));
  ({ startSession } = await import('./auth'));
  ({ POST } = await import('../../app/api/admin/leads/[id]/booking/route'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** A Saturday noon in New York. */
const NOW = Date.parse('2026-12-26T12:00:00-05:00');
const MINUTE = 60_000;
const file = (name: string) => path.join(dir, name);
const save = (name: string, value: object) => writeFileSync(file(name), JSON.stringify(value));
const readLead = (): Lead => JSON.parse(readFileSync(file('thumbtack.json'), 'utf8')).leads[0];
const saveLead = (change: Partial<Lead>) => save('thumbtack.json', { leads: [{ ...readLead(), ...change }], reviews: [], lastEventAt: '' });

const ASK = 'Jobber не ответил. Через пару минут нажмите «Продолжить», проверю, что уже создано.';
const NOT_YET = 'Jobber ещё не показал запись. Подождите пару минут и нажмите «Продолжить» ещё раз.';
const FAILED = 'Jobber вернул ошибку. Через пару минут нажмите «Продолжить», проверю, что уже создано.';
const NEWS = 'Клиент написал новое сообщение. Прочитайте его и откройте форму ещё раз.';
const NEWS_LATE = 'Визит записан, но клиент написал новое сообщение. Подтверждение не отправлено, ответьте в чате.';
const otherTime = (words: string) => `В сообщении клиенту другое время: «${words}».`;
const SEVERAL = 'В Jobber несколько подходящих записей. Проверьте там, прежде чем продолжать.';
const LOST = 'Не знаю, дошло ли подтверждение. Проверьте чат Thumbtack.';
const TEXT = 'Your appointment is confirmed.\n\nDate: Tuesday, December 29\nTime: 10 AM\nAddress: 5 Example St, 2, Testville, NY 11201\nPhone: (212) 555-0142';

const form: BookingForm = {
  name: 'Alex Sample', phone: '2125550142', street: '5 Example St', apt: '2', city: 'Testville', state: 'NY', zip: '11201',
  start: '2026-12-29T10:00', end: '2026-12-29T12:00', title: 'Install "two" shelves', lines: [
    { name: 'Shelves Installation', description: 'Wall shelves', category: 'SERVICE', taxable: true, price: '120', quantity: '1,5' },
    { name: 'Materials', description: '', category: 'PRODUCT', taxable: false, price: '83.77', quantity: '1' },
  ], notes: 'Agreed on $85', requestId: 'request-1', clientId: '', message: TEXT,
};
const newClient: BookingForm = { ...form, requestId: '' };

interface Row { id: string; createdAt: string }
interface Phone { id?: string; number: string; normalizedPhoneNumber: string | null; primary?: boolean }
interface Client extends Row { name: string; phones: Phone[] }
interface Property extends Row { clientId: string; address: { street1: string; street2: string | null; city?: string; province?: string; postalCode: string } }
interface Job extends Row { clientId: string; propertyId: string; title: string; requestId?: string; requestedAt?: string }
interface Visit extends Row { jobId: string; startAt: string | null; endAt: string | null }
let clients: Client[];
let properties: Property[];
let jobs: Job[];
let visits: Visit[];
let requests: Record<string, string>;
let calendar: object[] | null;

/** Mutations and Thumbtack calls, in order. */
let calls: string[];
let inputs: Record<string, Record<string, object>>;
let texts: string[];
let queries: string[];
/** What goes wrong with a call: 'refuse' is a userError, 'lost' was done but not answered, 'dropped' was never done, 'failed' is an error next to data. */
let trouble: Record<string, 'refuse' | 'lost' | 'dropped' | 'down' | 'empty' | 'failed'>;
/** The conversation as Thumbtack has it. */
let thread: object[];
/** Runs when a call arrives, before anything happens. */
let on: Record<string, () => void>;
let log: ReturnType<typeof mock.method<Console, 'error'>>;

const id = (kind: string, rows: Row[]) => `${kind}-${rows.length + 1}`;
const now = () => new Date().toISOString();
const utc = (at: { date: string; time: string; timezone: string }) => {
  assert.equal(at.timezone, 'America/New_York');
  return new Date(`${at.date}T${at.time}-05:00`).toISOString();
};
const add = <T extends Row>(rows: T[], row: T) => { rows.push(row); return row; };
const page = (nodes: object[]) => ({ nodes, pageInfo: { hasNextPage: false } });
const clientNode = (clientId: string) => {
  const client = clients.find((c) => c.id === clientId);
  client?.phones.forEach((p, i) => { p.id ??= `phone-${i + 1}`; });
  return client ? { ...client, clientProperties: page(properties.filter((p) => p.clientId === clientId)) } : null;
};

/* eslint-disable @typescript-eslint/no-explicit-any -- the inputs are what the code under test sends */
const mutations: Record<string, (v: any) => object> = {
  clientEdit: ({ id: clientId, input }) => {
    const client = clients.find((c) => c.id === clientId)!;
    const written = ({ number, ...rest }: any) => ({ ...rest, ...(number && { number, normalizedPhoneNumber: `+1${number}` }) });
    for (const change of input.phonesToEdit ?? []) Object.assign(client.phones.find((p) => p.id === change.id) ?? assert.fail('no such phone'), written(change));
    client.phones = client.phones.filter((p) => !input.phonesToDelete?.includes(p.id));
    client.phones.push(...(input.phonesToAdd ?? []).map(written));
    return { client: { id: clientId } };
  },
  clientCreate: ({ input }) => ({
    client: add(clients, {
      id: id('client', clients), createdAt: now(), name: [input.firstName, input.lastName].filter(Boolean).join(' '),
      phones: (input.phones ?? []).map((p: { number: string }) => ({ number: p.number, normalizedPhoneNumber: `+1${p.number}` })),
    }),
  }),
  propertyCreate: ({ clientId, input }) => ({
    properties: input.properties.map((p: any) => add(properties, { id: id('property', properties), createdAt: now(), clientId, address: p.address })),
  }),
  jobCreate: ({ input }) => {
    const { clientId } = properties.find((p) => p.id === input.propertyId)!;
    const job = add(jobs, { id: id('job', jobs), createdAt: now(), clientId, propertyId: input.propertyId, title: input.title, requestId: input.requestId });
    return { job: { id: job.id, jobberWebUri: `https://secure.getjobber.com/jobs/${job.id}` } };
  },
  visitCreate: ({ jobId, input }) => ({
    createdVisits: input.visits.map((v: any) => add(visits, { id: id('visit', visits), createdAt: now(), jobId, startAt: utc(v.schedule.startAt), endAt: utc(v.schedule.endAt) })),
  }),
};
/* eslint-enable @typescript-eslint/no-explicit-any */

function answerQuery(name: string, v: Record<string, string>): object | null {
  if (name === 'ReadCalendar') return calendar && { scheduledItems: { nodes: calendar, pageInfo: { hasNextPage: false, endCursor: null } } };
  if (name === 'BookingUser') return { user: { id: 'user-1' } };
  if (name === 'BookingRequest') return { request: requests[v.id] ? { client: clientNode(requests[v.id]) } : null };
  if (name === 'BookingClient') return { client: clientNode(v.id) };
  if (name === 'BookingClientsSince') return { clients: page(clients) };
  if (name === 'BookingPhones') return { clientPhones: page(clients.flatMap((c) => c.phones)) }; // the search may bring more than asked
  if (name === 'BookingJobs') {
    const { name, phones } = clients.find((c) => c.id === v.id)!;
    return { client: { name, phones, jobs: page(jobs.filter((j) => j.clientId === v.id).map((j) => ({ ...j, jobberWebUri: `https://secure.getjobber.com/jobs/${j.id}`, property: { id: j.propertyId }, request: j.requestId ? { id: j.requestId, createdAt: j.requestedAt ?? '2026-12-26T15:00:00.000Z' } : null }))) } };
  }
  if (name === 'BookingVisits') return { job: jobs.some((j) => j.id === v.id) ? { visits: page(visits.filter((x) => x.jobId === v.id)) } : null };
  return assert.fail(`unexpected query ${name}`);
}

function jobberAnswers({ query, variables }: { query: string; variables: Record<string, string> }): Response {
  const [, kind, name] = /^(query|mutation) (\w+)/.exec(query)!;
  const field = kind === 'mutation' ? /\{\s*(\w+)\(/.exec(query)![1] : name;
  on[field]?.();
  if (kind === 'mutation') {
    calls.push(field);
    inputs[field] = variables as never;
    // What customers and the owner wrote never becomes part of a query.
    for (const text of [form.name, form.street, form.title, form.notes]) assert.ok(!query.includes(text));
  } else queries.push(name);
  const wrong = trouble[field];
  if (wrong === 'dropped') throw new TypeError('network');
  if (wrong === 'down') return new Response('', { status: 503 });
  if (wrong === 'refuse') return Response.json({ data: { [field]: { userErrors: [{ message: 'Private detail refused', path: ['input', 'phones', '0'] }] } } });
  const data = kind === 'mutation' ? { [field]: { ...mutations[field](variables), userErrors: [] } } : answerQuery(name, variables);
  if (wrong === 'lost') throw new TypeError('network');
  if (wrong === 'failed') return Response.json({ data: { [field]: null }, errors: [{ message: 'Private detail failed', path: [field, 0], extensions: { code: 'INTERNAL' } }] });
  if (wrong === 'empty') return Response.json({ data: { [field]: { userErrors: [] } } });
  return data ? Response.json({ data }) : new Response('', { status: 503 });
}

const count = (call: string) => calls.filter((c) => c === call).length;
/** Presses again as the page does: with the form that was saved. */
const again = (change: Partial<BookingForm> = {}, seen = '', read = '') => { calls = []; return book('1', { ...form, ...readLead().booking?.form, ...change }, seen, read); };
const later = (minutes: number) => mock.timers.setTime(Date.now() + minutes * MINUTE);
const bookingNow = (): Booking => readLead().booking!;

beforeEach(async () => {
  mock.reset();
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  log = mock.method(console, 'error', () => {});
  [calls, inputs, texts, queries, trouble, on, calendar, thread] = [[], {}, [], [], {}, {}, [], []];
  const old = '2026-12-26T15:00:00.000Z';
  clients = [{ id: 'client-1', createdAt: old, name: 'Alex Sample', phones: [{ number: '(212) 555-0101', normalizedPhoneNumber: '+12125550101' }] }];
  [properties, jobs, visits, requests] = [[], [], [], { 'request-1': 'client-1' }];
  const tokens = { access: 'access', refresh: 'refresh', expiresAt: Date.parse('2100-01-01') };
  save('jobber-tokens.json', tokens);
  save('thumbtack-tokens.json', tokens);
  const lead: Lead = {
    id: '1', business: 'Handlyr', name: 'Alex Sample', phone: '(212) 555-0101', category: 'Shelves', description: '', address: '', details: [], times: [],
    attachments: [], estimate: '', leadPrice: '', createdAt: old, messages: [], status: 'open', answeredAt: '',
  };
  save('thumbtack.json', { leads: [lead], reviews: [], lastEventAt: '' });
  if (existsSync(file('reply-settings.json'))) rmSync(file('reply-settings.json'));
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (url.startsWith('https://api.getjobber.com/')) return jobberAnswers(body);
    assert.ok(url.startsWith('https://api.thumbtack.com/'), url);
    if (init.method !== 'POST') {
      on.thread?.();
      return trouble.thread ? new Response('', { status: 503 }) : Response.json({ data: thread });
    }
    const call = url.endsWith('/job-status') ? 'status' : 'message';
    on[call]?.();
    calls.push(call);
    if (call === 'message') texts.push(body.text);
    if (trouble[call] === 'lost') throw new TypeError('network');
    if (trouble[call] === 'refuse') return Response.json({ title: 'no' }, { status: 400 });
    return Response.json(call === 'message' ? { messageID: 'out', from: 'Business', text: body.text, sentAt: now() } : {});
  };
});

test('one press: phone, address, job, visit, then the status and the message', async () => {
  const { lead, problem } = await book('1', form);
  assert.equal(problem, undefined);
  assert.deepEqual(calls, ['clientEdit', 'propertyCreate', 'jobCreate', 'visitCreate', 'status', 'message']);
  assert.deepEqual(inputs.clientEdit, { id: 'client-1', input: { phonesToEdit: [{ id: 'phone-1', number: '2125550142', primary: true }] } });
  assert.deepEqual(inputs.propertyCreate, {
    clientId: 'client-1',
    input: { properties: [{ address: { street1: '5 Example St', street2: '2', city: 'Testville', province: 'NY', postalCode: '11201', country: 'US' } }] },
  });
  assert.deepEqual(inputs.jobCreate, {
    input: {
      propertyId: 'property-1', requestId: 'request-1', title: form.title, instructions: form.notes,
      lineItems: [
        { name: 'Shelves Installation', description: 'Wall shelves', category: 'SERVICE', taxable: true, unitPrice: 120, quantity: 1.5, saveToProductsAndServices: false },
        { name: 'Materials', category: 'PRODUCT', taxable: false, unitPrice: 83.77, quantity: 1, saveToProductsAndServices: false },
      ],
      invoicing: { invoicingType: 'FIXED_PRICE', invoicingSchedule: 'ON_COMPLETION' }, scheduling: { createVisits: false, notifyTeam: false },
    },
  });
  const at = (time: string) => ({ date: '2026-12-29', time, timezone: 'America/New_York' });
  assert.deepEqual(inputs.visitCreate, {
    jobId: 'job-1',
    input: { visits: [{ title: form.title, instructions: form.notes, schedule: { startAt: at('10:00:00'), endAt: at('12:00:00'), notifyTeam: false, teamMemberIdsToAssign: ['user-1'] } }] },
  });
  assert.deepEqual(texts, [TEXT]);
  assert.equal(lead.status, 'booked');
  assert.equal(lead.messages.at(-1)?.text, TEXT);
  assert.deepEqual(readLead(), JSON.parse(JSON.stringify(lead)));
  const { form: kept, ...rest } = bookingNow();
  assert.deepEqual(kept, form);
  assert.deepEqual(rest, {
    at: '2026-12-26T17:00:00.000Z', clientId: 'client-1', address: '5 Example St, 2, Testville, NY, 11201', propertyId: 'property-1',
    jobId: 'job-1', jobUrl: 'https://secure.getjobber.com/jobs/job-1', visitId: 'visit-1',
    start: '2026-12-29T15:00:00.000Z', end: '2026-12-29T17:00:00.000Z', message: 'sent',
  });
});

test('a change in Jobber gets 30 seconds', async () => {
  const limits: number[] = [];
  const real = AbortSignal.timeout;
  mock.method(AbortSignal, 'timeout', (ms: number) => { limits.push(ms); return real.call(AbortSignal, ms); });
  await book('1', form);
  assert.equal(limits.filter((ms) => ms === 30_000).length, 4);
});

test('a new client is created first, with the name in two parts', async () => {
  await book('1', { ...newClient, name: 'Alex van Sample' });
  assert.deepEqual(calls.slice(0, 2), ['clientCreate', 'propertyCreate']);
  assert.deepEqual(inputs.clientCreate, { input: { firstName: 'Alex', lastName: 'van Sample', phones: [{ number: '2125550142', primary: true }] } });
  assert.equal(count('clientEdit'), 0);
  assert.ok(!('requestId' in inputs.jobCreate.input));
});

test('without services the job has no lines', async () => {
  await book('1', { ...form, lines: [] });
  assert.ok(!('lineItems' in inputs.jobCreate.input));
});

test('what the client already has is used', async () => {
  properties = [
    { id: 'other-unit', createdAt: '', clientId: 'client-1', address: { street1: '5 Example Street', street2: 'Apt 3', postalCode: '11201' } },
    { id: 'no-unit', createdAt: '', clientId: 'client-1', address: { street1: '5 Example Street', street2: null, postalCode: '11201' } },
    { id: 'same', createdAt: '', clientId: 'client-1', address: { street1: '5 example street', street2: 'Apt. 2', postalCode: '11201-0001' } },
  ];
  await book('1', { ...form, phone: '2125550101' });
  assert.deepEqual(calls, ['jobCreate', 'visitCreate', 'status', 'message']);
  assert.equal(jobs[0].propertyId, 'same');
});

test('without a phone the client stays as it is', async () => {
  await book('1', { ...form, phone: '' });
  assert.equal(count('clientEdit'), 0);
});

test('a request that cannot be read, or is gone, stops everything', async () => {
  trouble = { BookingRequest: 'down' };
  assert.match((await book('1', form)).problem!, /ничего нового не создано/);
  trouble = {};
  assert.equal((await book('1', { ...form, requestId: 'gone' })).problem, 'Этой заявки уже нет в Jobber. Выберите другую.');
  trouble = { BookingUser: 'down' };
  assert.ok((await book('1', form)).problem);
  assert.deepEqual(calls, []);
  assert.equal(readLead().booking, undefined);
});

test('after a refused visit the retry starts from the visit', async () => {
  trouble = { visitCreate: 'refuse' };
  const first = await book('1', form);
  assert.match(first.problem!, /Private detail refused/); // the owner sees it, the log doesn't
  assert.equal(first.lead.status, 'open');
  assert.deepEqual(texts, []);
  assert.equal(bookingNow().pending, undefined);
  assert.equal(bookingNow().jobId, 'job-1');
  trouble = {};
  // The time, notes and message may still change.
  const { problem } = await again({ start: '2026-12-30T10:00', end: '2026-12-30T11:00', notes: 'New notes', message: 'See you Wednesday!' });
  assert.equal(problem, undefined);
  assert.deepEqual(calls, ['visitCreate', 'status', 'message']);
  assert.equal(bookingNow().start, '2026-12-30T15:00:00.000Z');
  assert.deepEqual(texts, ['See you Wednesday!']);
});

test('once a job exists its client, address and title are fixed', async () => {
  trouble = { visitCreate: 'refuse' };
  await book('1', form);
  trouble = {};
  for (const change of [{ street: '7 Other St' }, { requestId: '' }, { title: 'Else' }, { phone: '' }]) {
    assert.match((await again(change)).problem!, /Откройте форму ещё раз/);
    assert.deepEqual(calls, []);
  }
});

test('Jobber refuses: the customer hears nothing and the status stays', async () => {
  for (const step of ['clientEdit', 'propertyCreate', 'jobCreate']) {
    trouble = { [step]: 'refuse' };
    const { lead, problem } = await again();
    assert.match(problem!, /Jobber не принял данные/);
    assert.equal(lead.status, 'open');
    assert.equal(lead.booking!.pending, undefined);
  }
  assert.deepEqual(texts, []);
  assert.deepEqual(jobs, []);
});

const lookedFor: Record<string, string> = { clientCreate: 'BookingClientsSince', propertyCreate: 'BookingClient', jobCreate: 'BookingJobs', visitCreate: 'BookingVisits' };
const rowsOf = () => ({ clientCreate: clients.slice(1), propertyCreate: properties, jobCreate: jobs, visitCreate: visits });
type Step = keyof ReturnType<typeof rowsOf>;
const STEPS = Object.keys(lookedFor) as Step[];

test('after no answer nothing is looked for at once, and the next press finds what was created', async () => {
  for (const step of STEPS) {
    [clients, properties, jobs, visits, queries, texts] = [clients.slice(0, 1), [], [], [], [], []];
    saveLead({ booking: undefined, status: 'open', messages: [] });
    trouble = { [step]: 'lost' };
    calls = [];
    const first = await book('1', newClient);
    assert.equal(first.problem, ASK);
    assert.equal(calls.at(-1), step);
    assert.equal(first.lead.booking!.pending, { clientCreate: 'client', propertyCreate: 'property', jobCreate: 'job', visitCreate: 'visit' }[step]);
    if (step !== 'propertyCreate') assert.ok(!queries.includes(lookedFor[step]), step);
    trouble = {};
    later(3);
    assert.equal((await again()).problem, undefined, step);
    assert.equal(count(step), 0, step);
    assert.deepEqual(Object.values(rowsOf()).map((rows) => rows.length), [1, 1, 1, 1], step);
    assert.equal(bookingNow().at, new Date(first.lead.booking!.at).toISOString()); // still the first attempt
    assert.equal(bookingNow().pending, undefined);
    assert.equal(texts.length, 1);
  }
});

test('after no answer and nothing found it is created, but only when two minutes have passed', async () => {
  for (const step of STEPS) {
    [clients, properties, jobs, visits] = [clients.slice(0, 1), [], [], []];
    saveLead({ booking: undefined, status: 'open', messages: [] });
    trouble = { [step]: 'dropped' };
    await book('1', newClient);
    const before = readLead();
    trouble = {};
    later(1.9); // Jobber may still be working on it
    assert.equal((await again()).problem, NOT_YET, step);
    assert.deepEqual([calls, readLead()], [[], before], step);
    later(0.2);
    assert.equal((await again()).problem, undefined, step);
    assert.equal(count(step), 1);
    assert.deepEqual(Object.values(rowsOf()).map((rows) => rows.length), [1, 1, 1, 1], step);
  }
});

test('when looking fails, or several records fit, nothing is created', async () => {
  for (const step of STEPS) {
    [clients, properties, jobs, visits] = [clients.slice(0, 1), [], [], []];
    saveLead({ booking: undefined, status: 'open', messages: [] });
    trouble = { [step]: 'lost' };
    await book('1', newClient);
    const before = readLead();
    trouble = { [lookedFor[step]]: 'down' };
    assert.match((await again()).problem!, /ничего нового не создано/, step);
    assert.deepEqual(calls, []);
    trouble = {};
    const rows = rowsOf()[step] as Row[];
    ({ clientCreate: clients, propertyCreate: properties, jobCreate: jobs, visitCreate: visits }[step] as Row[]).push({ ...rows[0], id: 'twin' });
    assert.equal((await again()).problem, SEVERAL, step);
    assert.deepEqual(calls, []);
    assert.deepEqual(readLead(), before);
  }
  assert.deepEqual(texts, []);
});

test('an answer without the new record is an unknown outcome', async () => {
  trouble = { jobCreate: 'empty' };
  assert.equal((await book('1', form)).problem, ASK);
  assert.equal(bookingNow().pending, 'job');
  trouble = {};
  await again();
  assert.equal(jobs.length, 1);
});

test('only what this booking could have created is taken for it', async () => {
  trouble = { clientCreate: 'dropped' };
  await book('1', newClient);
  clients.push(
    { id: 'namesake', createdAt: now(), name: 'Alex Sample', phones: [{ number: '2125550177', normalizedPhoneNumber: null }] },
    { id: 'long-ago', createdAt: '2026-12-20T15:00:00Z', name: 'Alex Sample', phones: [{ number: '2125550142', normalizedPhoneNumber: null }] },
  );
  trouble = {};
  later(3);
  assert.match((await again()).problem!, /уже есть клиент с этим телефоном/); // not ours, so it isn't taken
  assert.deepEqual(calls, []);
  clients.pop();
  trouble = { jobCreate: 'dropped' };
  await again();
  assert.equal(clients.at(-1)!.id, bookingNow().clientId); // a client of its own
  const { clientId, propertyId } = bookingNow() as Required<Booking>;
  jobs.push(
    { id: 'elsewhere', createdAt: now(), clientId, propertyId: 'property-9', title: form.title },
    { id: 'before', createdAt: '2026-12-26T16:00:00Z', clientId, propertyId, title: form.title },
  );
  trouble = {};
  later(3);
  await again();
  assert.equal(count('jobCreate'), 1);
});

test('a job of another lead is never taken for this one', async () => {
  trouble = { jobCreate: 'dropped' };
  await book('1', form);
  const { clientId, propertyId } = bookingNow() as Required<Booking>;
  jobs.push({ id: 'neighbor', createdAt: now(), clientId, propertyId, title: form.title });
  save('thumbtack.json', { leads: [readLead(), { ...readLead(), id: '2', booking: { at: now(), jobId: 'neighbor' } }], reviews: [], lastEventAt: '' });
  trouble = {};
  later(3);
  await again();
  assert.equal(count('jobCreate'), 1);
  assert.equal(visits[0].jobId, bookingNow().jobId);
  assert.notEqual(bookingNow().jobId, 'neighbor');
});

test('without a phone a client is found by name, but not a namesake who has one', async () => {
  trouble = { clientCreate: 'lost' };
  await book('1', { ...newClient, phone: '' });
  trouble = {};
  clients.push({ id: 'namesake', createdAt: now(), name: 'Alex Sample', phones: [{ number: '2125550177', normalizedPhoneNumber: null }] });
  assert.equal((await again()).problem, undefined);
  assert.equal(bookingNow().clientId, 'client-2');
  assert.equal(count('clientCreate'), 0);
});

test('a client is looked for only after no answer, not after a refusal', async () => {
  trouble = { clientCreate: 'refuse' };
  await book('1', { ...newClient, phone: '' });
  trouble = {};
  clients.push({ id: 'namesake', createdAt: now(), name: 'Alex Sample', phones: [] });
  await again();
  assert.equal(count('clientCreate'), 1);
  assert.ok(!queries.includes('BookingClientsSince'));
  assert.notEqual(bookingNow().clientId, 'namesake');
});

test('once a client was created here, the name and phone are fixed, but another request may be chosen', async () => {
  for (const [step, wrong] of [['propertyCreate', 'refuse'], ['clientCreate', 'lost']] as const) {
    clients = clients.slice(0, 1);
    saveLead({ booking: undefined });
    trouble = { [step]: wrong };
    await book('1', newClient);
    trouble = {};
    for (const change of [{ name: 'Alexa Sample' }, { phone: '2125550143' }, { phone: '' }]) {
      assert.match((await again(change)).problem!, /Откройте форму ещё раз/);
      assert.deepEqual(calls, []);
    }
  }
  assert.equal((await again({ requestId: 'request-1', name: 'Alexa Sample', phone: '2125550143' })).problem, undefined);
  assert.equal(jobs[0].clientId, 'client-1');
});

test('a phone corrected in Jobber on a client created here does not get the old one back', async () => {
  trouble = { propertyCreate: 'refuse' };
  await book('1', newClient);
  trouble = {};
  clients[1].phones = [{ number: '2125550143', normalizedPhoneNumber: null }];
  assert.equal((await again()).problem, undefined);
  assert.equal(count('clientEdit'), 0);
  assert.equal(clients[1].phones.length, 1);
});

test('a phone changed while an address may be on its way waits too', async () => {
  trouble = { propertyCreate: 'dropped' };
  await book('1', { ...form, street: '7 Other St' });
  const before = readLead();
  trouble = {};
  assert.equal((await again({ street: '7 Other St', phone: '2125550143' })).problem, NOT_YET);
  assert.deepEqual([calls, readLead()], [[], before]);
});

test('after a refused client the name and phone may be corrected', async () => {
  trouble = { clientCreate: 'refuse' };
  await book('1', newClient);
  trouble = {};
  assert.equal((await again({ name: 'Alexa Sample', phone: '2125550143' })).problem, undefined);
  assert.deepEqual([clients[1].name, clients[1].phones[0].number], ['Alexa Sample', '2125550143']);
});

test('a phone that may have been added already is not added again at once', async () => {
  trouble = { clientEdit: 'dropped' };
  await book('1', form);
  trouble = {};
  assert.equal((await again()).problem, NOT_YET);
  later(3);
  assert.equal((await again()).problem, undefined);
  assert.equal(count('clientEdit'), 1);
  assert.deepEqual(clients[0].phones.map((p) => p.number), ['2125550142']);
});

test('a request that already has a job in Jobber gets no second one', async () => {
  const HAS_JOB = 'По этой заявке в Jobber уже есть работа. Проверьте её там.';
  const byHand = { id: 'by-hand', createdAt: '2026-12-26T15:30:00Z', clientId: 'client-1', propertyId: 'elsewhere', title: '', requestId: 'request-1' };
  jobs = [byHand];
  assert.equal((await book('1', form)).problem, HAS_JOB);
  assert.deepEqual([calls, readLead().booking], [[], undefined]);

  jobs = [{ ...byHand, requestId: 'another' }];
  trouble = { jobCreate: 'dropped' };
  assert.equal((await book('1', form)).problem, ASK);
  jobs.push(byHand);
  trouble = {};
  later(3);
  assert.equal((await again()).problem, HAS_JOB);
  assert.deepEqual(calls, []);
});

test('a job that was looked up may have a visit already', async () => {
  trouble = { jobCreate: 'lost' };
  await book('1', form);
  trouble = {};
  visits.push({ id: 'by-hand', createdAt: now(), jobId: 'job-1', startAt: '2026-12-29T15:00:00Z', endAt: '2026-12-29T17:00:00Z' });
  assert.equal((await again()).problem, undefined);
  assert.deepEqual([count('visitCreate'), bookingNow().visitId, texts.length], [0, 'by-hand', 1]);
});

test('while there is no job another address or request may still be chosen', async () => {
  clients.push({ id: 'client-2', createdAt: '', name: 'Robin Other', phones: [{ number: '2125550142', normalizedPhoneNumber: null }] });
  requests['request-2'] = 'client-2';
  trouble = { jobCreate: 'refuse' };
  await book('1', form);
  await again({ street: '7 Other St' });
  assert.deepEqual(calls, ['propertyCreate', 'jobCreate']);
  assert.equal(bookingNow().address, '7 Other St, 2, Testville, NY, 11201');
  trouble = {};
  assert.equal((await again({ requestId: 'request-2' })).problem, undefined);
  assert.equal(jobs[0].clientId, 'client-2');
  assert.equal(properties.find((p) => p.id === jobs[0].propertyId)!.clientId, 'client-2');
});

test('a visit found at another time is not confirmed', async () => {
  trouble = { visitCreate: 'lost' };
  await book('1', form);
  trouble = {};
  const { problem } = await again({ start: '2026-12-30T10:00', end: '2026-12-30T12:00', message: '' });
  assert.match(problem!, /уже создан в Jobber на 29 дек\., 10:00/);
  assert.deepEqual([calls, texts], [[], []]);
  assert.equal((await again({ start: form.start, end: form.end, message: TEXT })).problem, undefined);
  assert.equal(visits.length, 1);
});

test('a visit that Jobber put at another time is kept, and the customer hears nothing', async () => {
  const real = mutations.visitCreate;
  mutations.visitCreate = (v) => { const got = real(v); visits.at(-1)!.startAt = '2026-12-29T10:00:00Z'; return got; };
  const { lead, problem } = await book('1', form).finally(() => { mutations.visitCreate = real; });
  assert.match(problem!, /другое время/);
  assert.deepEqual([lead.status, lead.booking!.visitId, lead.booking!.start], ['booked', 'visit-1', '2026-12-29T10:00:00.000Z']);
  assert.deepEqual(texts, []);
});

test('two presses at once do the work once', async () => {
  const [one, two] = await Promise.all([book('1', form), book('1', form)]);
  assert.equal(count('jobCreate'), 1);
  assert.deepEqual([visits.length, texts.length], [1, 1]);
  assert.equal(one.problem, undefined);
  assert.match(two.problem!, /уже идёт/);
  assert.equal((await again()).problem, undefined); // finished: a late press changes nothing
  assert.deepEqual(calls, []);
});

test('a time that is taken is said once, and nothing is created before the owner has seen it', async () => {
  const busy = { __typename: 'Visit', startAt: '2026-12-29T16:00:00Z', endAt: '2026-12-29T17:00:00Z', allDay: false };
  for (const [items, warning] of [[[busy], 'Пересекается с другим визитом'], [null, 'Не удалось проверить расписание Jobber.']] as const) {
    calendar = items && [...items];
    const first = await book('1', form);
    assert.deepEqual([first.warning, first.problem], [warning, undefined]);
    assert.deepEqual(calls, []);
    assert.equal(readLead().booking, undefined);
    assert.equal((await book('1', form, 'Мало времени на дорогу')).warning, warning); // another warning isn't this one
  }
  assert.equal((await book('1', form, 'Не удалось проверить расписание Jobber.')).warning, undefined);
  assert.equal(jobs.length, 1);
});

test('a visit already in Jobber is found before the calendar would call its time taken', async () => {
  trouble = { visitCreate: 'lost' };
  await book('1', form);
  trouble = {};
  calendar = [{ __typename: 'Visit', startAt: visits[0].startAt, endAt: visits[0].endAt, allDay: false }];
  const { warning, problem } = await again();
  assert.deepEqual([warning, problem], [undefined, undefined]);
});

test('an emptied message is not sent', async () => {
  const { lead, problem } = await book('1', { ...form, message: '' });
  assert.deepEqual([lead.status, lead.booking!.message, problem, texts], ['booked', undefined, undefined, []]);
});

test('a message that may have arrived is not repeated', async () => {
  trouble = { message: 'lost' };
  const { lead, problem } = await book('1', form);
  assert.equal(problem, LOST);
  assert.equal(lead.booking!.message, 'unknown');
  assert.equal(lead.status, 'booked');
  assert.equal((await again()).problem, LOST);
  assert.equal(texts.length, 1);
});

test('a message left in the middle counts as unknown on the next run', async () => {
  await book('1', form);
  saveLead({ messages: [], booking: { ...bookingNow(), message: 'sending' } });
  assert.equal((await again()).problem, LOST);
  assert.equal(bookingNow().message, 'unknown');
  assert.deepEqual(calls, []);
});

/** The site stopped right after the visit was written down. */
async function crashAfterVisit() {
  await book('1', form);
  const { message, ...booking } = bookingNow();
  assert.equal(message, 'sent');
  saveLead({ status: 'open', statusAt: undefined, answeredAt: '', messages: [], booking });
  texts = [];
}

test('after a crash between the visit and the status a press does the rest, once', async () => {
  await crashAfterVisit();
  const { lead, problem } = await again({ message: 'See you!' });
  assert.equal(problem, undefined);
  assert.deepEqual([calls, texts], [['status', 'message'], ['See you!']]);
  assert.deepEqual([lead.status, lead.booking!.message, visits.length], ['booked', 'sent', 1]);
  assert.equal(confirmationProblem(lead), '');
  await again();
  assert.deepEqual(calls, []);
});

test('two presses after that crash send one message, and what was sent by hand is not repeated', async () => {
  await crashAfterVisit();
  await Promise.all([again(), again()]);
  assert.equal(texts.length, 1);

  await crashAfterVisit();
  saveLead({ messages: [{ id: 'by-hand', from: 'business', text: TEXT, sentAt: now(), attachments: [] }] });
  const { lead, problem } = await again();
  assert.deepEqual([problem, calls, lead.status, lead.booking!.message], [undefined, ['status'], 'booked', 'sent']);
});

test('when the visit exists only the message may still change', async () => {
  await crashAfterVisit();
  for (const change of [{ start: '2026-12-29T11:00' }, { end: '2026-12-29T13:00' }, { notes: 'Else' }, { street: '7 Other St' }]) {
    assert.match((await again(change)).problem!, /Откройте форму ещё раз/);
  }
  const { lead } = await again({ message: '' });
  assert.deepEqual([lead.status, texts, confirmationProblem(lead)], ['booked', [], '']);
});

test('a visit whose day has passed is still looked for, but not created or confirmed', async () => {
  const late = () => mock.timers.setTime(Date.parse('2026-12-31T12:00:00-05:00'));
  const next = { form: { ...form, start: '2027-01-05T10:00', end: '2027-01-05T12:00', message: 'See you Tuesday, January 5!' } };
  jar.clear();
  await startSession();
  trouble = { visitCreate: 'dropped' };
  await book('1', form);
  trouble = {};
  late();
  assert.match((await press({ form })).problem, /дата уже прошла/);
  assert.equal(count('visitCreate'), 1);
  assert.equal((await press({ form: { ...form, start: '2026-12-30T10:00', end: '2026-12-30T12:00', message: '' } })).status, 400); // not the saved one
  assert.equal((await press(next)).problem, undefined);
  assert.equal(visits.length, 1);

  mock.timers.setTime(NOW);
  [jobs, visits, texts] = [[], [], []];
  saveLead({ booking: undefined, status: 'open', messages: [] });
  trouble = { visitCreate: 'lost' };
  await book('1', form);
  trouble = {};
  late();
  const { lead, problem } = await press({ form });
  assert.equal(problem, 'Время визита уже прошло, подтверждение не отправлено.');
  assert.deepEqual([lead.status, lead.booking.visitId, visits.length, texts], ['booked', 'visit-1', 1, []]);
});

test('a refused message or status leaves the booking', async () => {
  trouble = { message: 'refuse', status: 'refuse' };
  const { lead, problem } = await book('1', form);
  assert.match(problem!, /Статус не дошёл до Thumbtack.*Подтверждение не отправлено/);
  assert.deepEqual([lead.status, lead.unsent, lead.booking!.message, lead.booking!.visitId], ['booked', true, undefined, 'visit-1']);
});

test('when the chat cannot be read again nothing is created', async () => {
  trouble = { thread: 'down' };
  assert.match((await book('1', form)).problem!, /^Не удалось перечитать чат, ничего нового не создано\. Thumbtack вернул ошибку 503\.$/);
  rmSync(file('thumbtack-tokens.json'));
  assert.match((await book('1', form)).problem!, /Сначала войдите в Thumbtack/);
  assert.deepEqual([calls, readLead().booking, readLead().status], [[], undefined, 'open']);
});

/** A customer's message as Thumbtack sends it. */
const wrote = (messageID: string, text = 'Sorry, I have to cancel') => ({ messageID, from: 'Customer', text, sentAt: now() });
const saved = (messageId: string): Message => ({ id: messageId, from: 'customer', text: 'Yes', sentAt: now(), attachments: [] });

test('a customer message the form was not opened with stops everything', async () => {
  saveLead({ messages: [saved('yes')] });
  thread = [wrote('yes')];
  later(1);
  thread.push(wrote('cancel'));
  const { lead, problem } = await book('1', form, '', 'yes');
  assert.equal(problem, NEWS);
  assert.deepEqual([calls, lead.booking, lead.messages.map((m) => m.id), needsReply(lead)], [[], undefined, ['yes', 'cancel'], true]);
  // A page that doesn't say what it has read is treated the same.
  assert.equal((await book('1', form)).problem, NEWS);
  assert.equal((await book('1', form, '', 'cancel')).problem, undefined);
  assert.equal(texts.length, 1);
});

test('a customer message that comes during the work stops the confirmation, and still waits for an answer', async () => {
  const arrivals: Record<string, () => void> = {
    jobCreate: () => { thread = [wrote('cancel')]; }, // only in Thumbtack
    visitCreate: () => saveLead({ messages: [{ ...saved('cancel'), text: 'Sorry' }] }), // the event about it came
    status: () => { thread = [wrote('cancel')]; },
  };
  for (const message of [TEXT, '']) {
    for (const [step, arrive] of Object.entries(arrivals)) {
      [jobs, visits, thread, texts] = [[], [], [], []];
      saveLead({ booking: undefined, status: 'open', messages: [], answeredAt: '', statusAt: undefined });
      later(1);
      on = { [step]: () => { arrive(); later(1); } };
      const { lead, problem } = await book('1', { ...form, message });
      assert.equal(problem, NEWS_LATE, step);
      assert.deepEqual([texts, lead.status, lead.booking!.message, needsReply(lead)], [[], 'booked', undefined, true], step);
      assert.deepEqual(readLead(), JSON.parse(JSON.stringify(lead)));
    }
  }
});

test('a booking without news is out of the ones to answer', async () => {
  for (const message of [TEXT, '']) {
    [jobs, visits] = [[], []];
    saveLead({ booking: undefined, status: 'open', messages: [saved('yes')], answeredAt: '' });
    assert.equal(needsReply((await book('1', { ...form, message }, '', 'yes')).lead), false);
  }
});

test('when the chat cannot be read before the confirmation it is not sent', async () => {
  saveLead({ messages: [saved('yes')] });
  on.visitCreate = () => { trouble = { thread: 'down' }; };
  const { lead, problem } = await book('1', form, '', 'yes');
  assert.match(problem!, /^Визит записан, но не удалось перечитать чат\. .*503\. Подтверждение не отправлено/);
  assert.deepEqual([texts, lead.status, lead.booking!.message, needsReply(lead)], [[], 'booked', undefined, true]);
});

test('pressing "Продолжить" looks at the chat again', async () => {
  trouble = { visitCreate: 'refuse' };
  await book('1', form);
  trouble = {};
  thread = [wrote('cancel')];
  assert.equal((await again()).problem, NEWS);
  assert.deepEqual([calls, visits], [[], []]);

  // The visit was made without an answer, or the site stopped after it: only the status is left.
  for (const lost of [true, false]) {
    [jobs, visits, thread, texts] = [[], [], [], []];
    saveLead({ booking: undefined, status: 'open', messages: [], answeredAt: '' });
    if (lost) {
      trouble = { visitCreate: 'lost' };
      await book('1', form);
      trouble = {};
    } else await crashAfterVisit();
    thread = [wrote('cancel')];
    const { lead, problem } = await again();
    assert.equal(problem, NEWS_LATE);
    assert.deepEqual([calls, texts, lead.status, needsReply(lead)], [['status'], [], 'booked', true]);
  }
});

test('a message that names another day or time is refused before anything is created', async () => {
  const moved = { ...form, start: '2026-12-29T14:00', end: '2026-12-29T16:00' };
  assert.equal((await book('1', moved)).problem, otherTime('10 AM'));
  assert.deepEqual([calls, readLead().booking], [[], undefined]);
  await crashAfterVisit();
  assert.equal((await again({ message: 'See you at 3 PM!' })).problem, otherTime('3 PM'));
  assert.deepEqual([calls, texts, readLead().status], [[], [], 'open']);
  assert.equal((await again({ message: 'All set, thank you!' })).problem, undefined);
});

test('an address that reads like a day or an hour is not another time', async () => {
  const place = { street: '5 March 3 St', apt: '9 PM' };
  const message = confirmation({ ...newClient, ...place }).en;
  assert.equal((await book('1', { ...newClient, ...place, message })).problem, undefined);
  assert.deepEqual(texts, [message]);
});

test('a visit added by hand after a refusal is used, not doubled', async () => {
  trouble = { visitCreate: 'refuse' };
  await book('1', form);
  trouble = {};
  visits.push({ id: 'by-hand', createdAt: now(), jobId: 'job-1', startAt: '2026-12-29T15:00:00Z', endAt: '2026-12-29T17:00:00Z' });
  assert.match((await again({ start: '2026-12-30T10:00', end: '2026-12-30T12:00', message: '' })).problem!, /уже создан в Jobber на 29 дек\./);
  assert.deepEqual(calls, []);
  assert.equal((await again()).problem, undefined);
  assert.deepEqual([calls, visits.length, bookingNow().visitId], [['status', 'message'], 1, 'by-hand']);
});

test('an error next to data is told apart from silence, and its outcome is looked for too', async () => {
  trouble = { jobCreate: 'failed' };
  assert.equal((await book('1', form)).problem, FAILED);
  assert.equal(bookingNow().pending, 'job');
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['Jobber API BookingJobCreate: 200 INTERNAL jobCreate.0']]);
  trouble = {};
  assert.equal((await again()).problem, undefined);
  assert.equal(jobs.length, 1);
});

test('no confirmation goes out for a start that has passed', async () => {
  const early = { ...form, start: '2026-12-26T10:00', end: '2026-12-26T12:30', message: 'See you soon!' };
  const { warning } = await book('1', early);
  assert.equal(warning, 'Это время уже прошло.');
  assert.deepEqual(calls, []);
  const { lead, problem } = await book('1', early, warning);
  assert.equal(problem, 'Время визита уже прошло, подтверждение не отправлено.');
  assert.deepEqual([lead.status, visits.length, texts], ['booked', 1, []]);
});

test('a new client whose phone Jobber already has is not created', async () => {
  const HAS_CLIENT = 'В Jobber уже есть клиент с этим телефоном. Выберите его заявку или запишите визит в Jobber.';
  assert.equal((await book('1', { ...newClient, phone: '2125550101' })).problem, HAS_CLIENT);
  assert.deepEqual([calls, readLead().booking], [[], undefined]);
  trouble = { BookingPhones: 'down' };
  assert.match((await book('1', newClient)).problem!, /ничего нового не создано/);
  trouble = {};
  queries = [];
  assert.equal((await book('1', { ...newClient, phone: '' })).problem, undefined);
  assert.ok(!queries.includes('BookingPhones'));
});

test('each step is written down before and after it, and a message coming meanwhile is kept', async () => {
  const seen: (string | undefined)[] = [];
  for (const step of ['clientEdit', 'propertyCreate', 'jobCreate', 'visitCreate']) on[step] = () => { seen.push(readLead().booking?.pending); };
  on.message = () => { seen.push(readLead().booking?.message); };
  on.jobCreate = () => {
    seen.push(readLead().booking?.pending);
    saveLead({ messages: [{ id: 'in', from: 'business', text: 'One moment', sentAt: now(), attachments: [] }] });
  };
  const { lead } = await book('1', form);
  assert.deepEqual(seen, ['client', 'property', 'job', 'visit', 'sending']);
  assert.deepEqual(lead.messages.map((m) => m.id).sort(), ['in', 'out']);
});

test('a lead closed or deleted meanwhile stops the rest', async () => {
  on.propertyCreate = () => saveLead({ status: 'lost' });
  assert.ok((await book('1', form)).problem);
  assert.equal(count('jobCreate'), 0);

  saveLead({ status: 'open', booking: undefined });
  on = { propertyCreate: () => {}, visitCreate: () => saveLead({ status: 'lost' }) };
  const closed = await book('1', form);
  assert.match(closed.problem!, /остался в Jobber/);
  assert.deepEqual([closed.lead.status, closed.lead.booking!.visitId, texts], ['lost', 'visit-1', []]);

  jobs = [];
  saveLead({ status: 'open', booking: undefined });
  on = { jobCreate: () => save('thumbtack.json', { leads: [], reviews: [], lastEventAt: '' }) };
  assert.match((await book('1', form)).problem!, /удалена/);
  assert.equal(count('visitCreate'), 1);
});

test('a link to anything but Jobber is not kept', async () => {
  const real = mutations.jobCreate;
  mutations.jobCreate = (v) => { const got = real(v) as { job: { jobberWebUri: string } }; got.job.jobberWebUri = 'https://secure.getjobber.com.example/1'; return got; };
  await book('1', form).finally(() => { mutations.jobCreate = real; });
  assert.equal(bookingNow().jobUrl, undefined);
  assert.equal(bookingNow().message, 'sent');
});

const AUTO = { replies: 1, followUps: 0, seen: [], sent: [], replyAt: '2026-12-26T16:59:00.000Z', log: [] };

test('automatic replies stop for a lead that is being booked', async () => {
  saveLead({ auto: AUTO });
  on.BookingRequest = () => { calls.push(`stopped: ${readLead().auto?.stopped}`); };
  await book('1', form);
  assert.equal(calls[0], 'stopped: true');

  // Whatever started them again, a booking is in the way. No AI is asked: an unexpected request would fail the test.
  for (const booking of [{ at: now(), pending: 'job' as const }, bookingNow()]) {
    saveLead({ status: 'open', answeredAt: '', messages: [], booking, auto: AUTO });
    calls = [];
    await runAutopilot();
    assert.deepEqual([calls, readLead().auto?.log.at(-1)?.note], [[], 'Заявка записывается в Jobber.']);
  }
});

test('a repeated event does not start automatic replies for a booked lead', async () => {
  save('reply-settings.json', { handlyr: { autoSince: '2026-12-01T00:00:00.000Z' } });
  const event = { kind: 'lead' as const, lead: readLead() };
  saveLead({ createdAt: now(), booking: { at: now() } });
  await planReply('production', { ...event, lead: { ...event.lead, createdAt: now() } });
  assert.equal(readLead().auto, undefined);
  saveLead({ booking: undefined });
  await planReply('production', event);
  assert.ok(readLead().auto);
});

test('while an automatic reply is leaving, the booking waits', async () => {
  saveLead({ auto: { ...AUTO, sending: now() } });
  assert.match((await book('1', form)).problem!, /ИИ/);
  assert.deepEqual(calls, []);
});

test('nothing about the customer is logged', async () => {
  for (const step of [...STEPS, 'message', 'status', 'BookingUser']) {
    for (const wrong of ['refuse', 'lost', 'down', 'failed'] as const) {
      clients = clients.slice(0, 1);
      saveLead({ booking: undefined, status: 'open', messages: [] });
      trouble = { [step]: wrong };
      await book('1', newClient);
    }
  }
  const logged = JSON.stringify(log.mock.calls.map((c) => c.arguments.map(String)));
  assert.ok(log.mock.callCount() >= 3 * STEPS.length);
  assert.doesNotMatch(logged, /Alex|Sample|Example|0142|Testville|Private|shelves/);
});

const press = async (body: unknown, query = '', type = 'application/json') => {
  const res = await POST(
    new Request(`http://localhost/api/admin/leads/1/booking${query}`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: '1' }) },
  );
  return { status: res.status, ...(await res.json()) };
};

test('the route takes only a signed-in owner, a real open lead and a finished form', async () => {
  jar.clear();
  assert.equal((await press({ form })).status, 401);
  await startSession();
  assert.equal((await press({ form }, '', 'text/plain')).status, 415);
  assert.equal((await press({ form }, '?env=staging')).status, 400);
  for (const body of [null, [], {}, { form: { ...form, requestId: null } }, { form: { ...form, street: '' } }]) assert.equal((await press(body)).status, 400);
  saveLead({ status: 'lost' });
  assert.equal((await press({ form })).status, 409);
  saveLead({ status: 'open' });
  rmSync(file('jobber-tokens.json'));
  assert.equal((await press({ form })).status, 409);
  assert.deepEqual([calls, readLead().booking], [[], undefined]);
});

test('the route returns a warning, then books when it was seen', async () => {
  jar.clear();
  await startSession();
  calendar = null;
  const first = await press({ form });
  assert.equal(first.status, 200);
  const second = await press({ form, seen: first.warning });
  assert.equal(second.lead.booking.visitId, 'visit-1');
  assert.equal((await press({ form })).lead.booking.visitId, 'visit-1');
  assert.equal(visits.length, 1);
});

const phone = (number: string, phoneId: string): Phone => ({ id: phoneId, number, normalizedPhoneNumber: `+1${number}` });
const [THUMBTACK, OWN, THIRD] = [phone('2125550101', 'relay'), phone('2125550142', 'own'), phone('2125550177', 'third')];

test("the customer's number takes the place of the one from Thumbtack", async () => {
  const cases: [Phone[], object | undefined, string[]][] = [
    [[THIRD, THUMBTACK], { phonesToEdit: [{ id: 'relay', number: OWN.number, primary: true }] }, [THIRD.number, OWN.number]],
    [[THIRD], { phonesToAdd: [{ number: OWN.number, primary: true }] }, [THIRD.number, OWN.number]],
    [[THUMBTACK, OWN, THIRD], { phonesToEdit: [{ id: 'own', primary: true }], phonesToDelete: ['relay'] }, [OWN.number, THIRD.number]],
    [[OWN, THIRD], undefined, [OWN.number, THIRD.number]],
  ];
  for (const choice of [{ requestId: 'request-1' }, { requestId: '', clientId: 'client-1' }]) {
    for (const [before, input, after] of cases) {
      [jobs, visits, inputs] = [[], [], {}];
      clients[0].phones = before.map((p) => ({ ...p }));
      saveLead({ booking: undefined, status: 'open', messages: [] });
      assert.equal((await book('1', { ...form, ...choice })).problem, undefined);
      assert.deepEqual(inputs.clientEdit?.input, input);
      assert.deepEqual(clients[0].phones.map((p) => p.number), after);
    }
  }
});

test("without a number from Thumbtack the customer's is only added", async () => {
  saveLead({ phone: '', booking: undefined, status: 'open', messages: [] });
  clients[0].phones = [{ ...THUMBTACK }];
  await book('1', form);
  assert.deepEqual(inputs.clientEdit, { id: 'client-1', input: { phonesToAdd: [{ number: OWN.number, primary: true }] } });
});

test('a phone edit that was carried out without an answer is not repeated', async () => {
  for (const phones of [[THUMBTACK], [THUMBTACK, OWN], [THIRD]]) {
    [jobs, visits] = [[], []];
    clients[0].phones = phones.map((p) => ({ ...p }));
    saveLead({ booking: undefined, status: 'open', messages: [] });
    trouble = { clientEdit: 'lost' };
    assert.equal((await book('1', form)).problem, ASK);
    assert.equal(bookingNow().pending, 'client');
    const after = clients[0].phones.map((p) => p.number);
    trouble = {};
    assert.equal((await again()).problem, undefined);
    assert.equal(count('clientEdit'), 0);
    assert.deepEqual(clients[0].phones.map((p) => p.number), after);
  }
});

const chosen: BookingForm = { ...form, requestId: '', clientId: 'client-1' };

test('a client chosen without a request gets the job, with no request in it', async () => {
  properties = [{ id: 'home', createdAt: '', clientId: 'client-1', address: { street1: '5 Example Street', street2: '2', postalCode: '11201' } }];
  assert.equal((await book('1', chosen)).problem, undefined);
  assert.deepEqual(calls, ['clientEdit', 'jobCreate', 'visitCreate', 'status', 'message']);
  assert.ok(!('requestId' in inputs.jobCreate.input));
  assert.deepEqual([jobs[0].clientId, jobs[0].propertyId, clients.length], ['client-1', 'home', 1]);
  assert.equal(bookingNow().form?.clientId, 'client-1');
});

test('a chosen client that is gone or cannot be read stops everything', async () => {
  assert.equal((await book('1', { ...chosen, clientId: 'gone' })).problem, 'Этого клиента уже нет в Jobber. Выберите другого.');
  trouble = { BookingClient: 'down' };
  assert.match((await book('1', chosen)).problem!, /ничего нового не создано/);
  assert.deepEqual([calls, readLead().booking], [[], undefined]);
});

test('what was made for one client is of no use for another', async () => {
  clients.push({ id: 'client-2', createdAt: '', name: 'Alex Sample', phones: [{ ...THIRD }] });
  trouble = { jobCreate: 'refuse' };
  await book('1', chosen);
  assert.equal(bookingNow().clientId, 'client-1');
  trouble = {};
  assert.equal((await again({ clientId: 'client-2' })).problem, undefined);
  assert.deepEqual(calls, ['clientEdit', 'propertyCreate', 'jobCreate', 'visitCreate', 'status', 'message']);
  assert.equal(jobs[0].clientId, 'client-2');
});

test('from a chosen client to a new one, and from a new one to a chosen, nothing is mixed up', async () => {
  trouble = { jobCreate: 'refuse' };
  await book('1', chosen);
  await again({ clientId: '', phone: '2125550143' }); // the name and phone aren't fixed: that client wasn't made here
  assert.equal(calls[0], 'clientCreate');
  assert.equal(bookingNow().clientId, 'client-2');
  trouble = {};
  assert.equal((await again({ clientId: 'client-1', phone: '' })).problem, undefined);
  assert.equal(jobs[0].clientId, 'client-1');
  assert.equal(clients.length, 2);
});

test('once a job may exist, its chosen client is fixed', async () => {
  trouble = { jobCreate: 'lost' };
  await book('1', chosen);
  trouble = {};
  assert.match((await again({ clientId: 'client-2' })).problem!, /Откройте форму ещё раз/);
  assert.equal((await again()).problem, undefined);
  assert.equal(jobs.length, 1);
});

test('a booking interrupted before clients could be chosen goes on', async () => {
  for (const step of STEPS) {
    [clients, properties, jobs, visits] = [clients.slice(0, 1), [], [], []];
    saveLead({ booking: undefined, status: 'open', messages: [] });
    trouble = { [step]: 'lost' };
    await book('1', newClient);
    trouble = {};
    const { clientId, ...old } = bookingNow().form!;
    assert.equal(clientId, '');
    saveLead({ booking: { ...bookingNow(), form: old as BookingForm } });
    assert.equal((await again({ clientId: '' })).problem, undefined, step);
    assert.deepEqual(Object.values(rowsOf()).map((rows) => rows.length), [1, 1, 1, 1], step);
  }
});

test('an untidy address in the card is the same address', async () => {
  const untidy = [
    { street1: '5 Example St', street2: 'Brooklyn', city: 'Brooklyn', province: 'New York', postalCode: '11201' },
    { street1: '5 Example Street Apt 2', street2: 'Brooklyn', city: 'Brooklyn', province: 'New York', postalCode: '11201' },
  ];
  for (const [i, apt] of ['', '2'].entries()) {
    [jobs, visits, calls] = [[], [], []];
    properties = untidy.map((address, n) => ({ id: `untidy-${n}`, createdAt: '', clientId: 'client-1', address }));
    saveLead({ booking: undefined, status: 'open', messages: [] });
    await book('1', { ...form, city: 'Brooklyn', apt });
    assert.equal(count('propertyCreate'), 0);
    assert.equal(jobs[0].propertyId, `untidy-${i}`);
  }
});

test("a customer's number that is also Thumbtack's is added when the card has none, and replaces nothing", async () => {
  clients[0].phones = [{ ...THIRD }];
  await book('1', { ...form, phone: THUMBTACK.number });
  assert.deepEqual(inputs.clientEdit, { id: 'client-1', input: { phonesToAdd: [{ number: THUMBTACK.number, primary: true }] } });
  [jobs, calls] = [[], []];
  clients[0].phones = [{ ...THUMBTACK }, { ...THIRD }];
  saveLead({ booking: undefined, status: 'open', messages: [] });
  await book('1', { ...form, phone: THUMBTACK.number });
  assert.equal(count('clientEdit'), 0);
});

test("a number that is another lead's deletes nothing", async () => {
  clients[0].phones = [{ ...THUMBTACK }, { ...OWN }];
  save('thumbtack.json', { leads: [readLead(), { ...readLead(), id: '2', phone: '(212) 555-0142' }], reviews: [], lastEventAt: '' });
  assert.equal((await book('1', form)).problem, undefined);
  assert.equal(count('clientEdit'), 0);
  assert.equal(clients[0].phones.length, 2);
});

test("a chosen client who has a job from this lead's request gets no second one", async () => {
  const HAS_JOB = 'По этой заявке в Jobber уже есть работа. Проверьте её там.';
  const made = (requestedAt: string) => ({ id: 'by-hand', createdAt: '2026-12-26T15:30:00Z', clientId: 'client-1', propertyId: 'elsewhere', title: '', requestId: 'request-1', requestedAt });
  const [now15, days, month] = ['2026-12-26T15:10:00Z', '2026-12-23T15:00:00Z', '2026-11-20T15:00:00Z'];
  const cases: [Phone, string, boolean][] = [
    [THIRD, now15, true], // by the name, within the hour
    [THUMBTACK, days, true], // by Thumbtack's number, within the week
    [THIRD, days, false], [THUMBTACK, month, false], // an earlier order of the same client
  ];
  for (const [number, at, isRefused] of cases) {
    [jobs, visits, calls] = [[made(at)], [], []];
    clients[0].phones = [{ ...number }];
    saveLead({ booking: undefined, status: 'open', messages: [] });
    const { problem } = await book('1', chosen);
    assert.equal(problem, isRefused ? HAS_JOB : undefined, `${number.id} ${at}`);
    if (isRefused) assert.deepEqual([calls, readLead().booking], [[], undefined]);
  }

  // Made by hand while our own try had no answer.
  jobs = [];
  saveLead({ booking: undefined, status: 'open', messages: [] });
  trouble = { jobCreate: 'dropped' };
  await book('1', chosen);
  jobs.push(made(now15));
  trouble = {};
  later(3);
  assert.equal((await again()).problem, HAS_JOB);
  assert.deepEqual(calls, []);
});

test('what the chat said stays with the booking, whoever is chosen', async () => {
  const said = { street: '', apt: '', city: '', state: '', zip: '', phone: '', chatRead: true };
  jar.clear();
  await startSession();
  clients.push({ id: 'client-2', createdAt: '', name: 'Alex Sample', phones: [] });
  trouble = { propertyCreate: 'refuse' };
  await press({ form: chosen, said });
  assert.deepEqual(bookingNow().said, said);
  await press({ form: { ...chosen, clientId: 'client-2' } }); // a page that doesn't send it
  assert.deepEqual([bookingNow().said, bookingNow().clientId], [said, 'client-2']);
  await press({ form: chosen, said: { street: 5 } });
  assert.deepEqual(bookingNow().said, said);
});
