import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';
import type { Lead } from './leads';
import { DEFAULT_MODEL } from './aiModels';
import { emptyRules } from './rules';
import type { Slot } from './slots';

// Free times from Jobber to the customer, with fake Jobber, Thumbtack and Claude.

const dir = mkdtempSync(path.join(tmpdir(), 'replies-'));
Object.assign(process.env, {
  ADMIN_DATA_DIR: dir, ANTHROPIC_API_KEY: 'test-key', THUMBTACK_CLIENT_ID: 'test-id', THUMBTACK_CLIENT_SECRET: 'test-secret',
  JOBBER_CLIENT_ID: 'test-id', JOBBER_CLIENT_SECRET: 'test-secret', JOBBER_API_VERSION: '2000-01-01',
});

let runAutopilot: typeof import('./autopilot').runAutopilot;
let tryFirstReply: typeof import('./trial').tryFirstReply;
let draftReply: typeof import('./draft').draftReply;
before(async () => {
  ({ runAutopilot } = await import('./autopilot'));
  ({ tryFirstReply } = await import('./trial'));
  ({ draftReply } = await import('./draft'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const FLAW = 'ИИ назвал время, которого нет среди свободных, ответ не отправлен.';
/** A Saturday noon in New York. */
const NOW = Date.parse('2026-12-26T12:00:00-05:00');
const file = (name: string) => path.join(dir, name);
const save = (name: string, value: object) => writeFileSync(file(name), JSON.stringify(value));
const savedLead = (): Lead => JSON.parse(readFileSync(file('thumbtack.json'), 'utf8')).leads[0];

type Answer = { reply: string; offers: string[] };
const OFFER: Answer = { reply: 'I can come Tuesday at 10 AM. Does that work?', offers: ['2026-12-29T10:00'] };
const PLAIN: Answer = { reply: 'What size is the shelf?', offers: [] };

let answer: Answer;
/** What Jobber says to each read: visits, or null when it's down. */
let calendars: (object[] | null)[];
let steps: string[];
let sent: string[];
let question: { system: string; text: string; schema: { required: string[] } };

const visit = { __typename: 'Visit', startAt: '2026-12-29T15:00:00Z', endAt: '2026-12-29T16:00:00Z', allDay: false };
const now = () => new Date().toISOString();

beforeEach(() => {
  mock.reset();
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  mock.method(console, 'error', () => {});
  [answer, calendars, steps, sent] = [OFFER, [[], []], [], []];
  const tokens = { access: 'access', refresh: 'refresh', expiresAt: Date.parse('2100-01-01') };
  save('jobber-tokens.json', tokens);
  save('thumbtack-tokens.json', tokens);
  save('reply-settings.json', { handlyr: { current: { ...emptyRules(), how: 'Be kind.' }, autoSince: '2026-12-01T00:00:00.000Z', trial: true } });
  const lead: Lead = {
    id: '1', business: 'Handlyr', name: 'Sample Person', phone: '', category: 'Shelves', description: 'Two shelves', address: '11201', details: [], times: [],
    attachments: [], estimate: '', leadPrice: '', createdAt: now(), messages: [], status: 'open', answeredAt: '',
    auto: { replies: 0, followUps: 0, seen: [], sent: [], replyAt: now(), log: [] },
  };
  save('thumbtack.json', { leads: [lead], reviews: [], lastEventAt: '' });
  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (url.startsWith('https://api.getjobber.com/')) {
      steps.push('jobber');
      const nodes = calendars.shift();
      return nodes ? Response.json({ data: { scheduledItems: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } } }) : new Response('', { status: 503 });
    }
    if (url.startsWith('https://api.anthropic.com/')) {
      steps.push('ai');
      question = { system: body.system, text: body.messages[0].content.at(-1).text, schema: body.output_config.format.schema };
      const text = JSON.stringify({ send: true, finished: false, reason: '', russian: 'Перевод', ...answer });
      return Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'test', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
    }
    assert.ok(url.startsWith('https://api.thumbtack.com/'), url);
    if (init.method !== 'POST') {
      steps.push('messages');
      return Response.json({ data: [] });
    }
    steps.push('send');
    sent.push(body.text);
    return Response.json({ messageID: 'out', from: 'Business', text: body.text, sentAt: now() });
  };
});

test('an automatic reply offers a free time, read again right before sending', async () => {
  await runAutopilot();
  assert.deepEqual(sent, [OFFER.reply]);
  assert.deepEqual(steps, ['messages', 'jobber', 'ai', 'messages', 'jobber', 'send']);
  assert.match(question.text, /"free_times": \[\s*\{\s*"id": "2026-12-26T15:00",\s*"label": "Saturday, December 26, 3:00 PM"/);
  assert.match(question.system, /TIME: "free_times" lists the only visit start times that are free/);
  assert.doesNotMatch(question.system, /You can't see the owner's calendar/);
  assert.ok(question.schema.required.includes('offers'));
});

test('a time taken while the AI was writing stops the lead', async () => {
  calendars = [[], [visit]];
  await runAutopilot();
  assert.deepEqual(sent, []);
  const { auto } = savedLead();
  assert.equal(auto?.log.at(-1)?.note, FLAW);
  assert.ok(auto?.stopped && auto.handoffAt);
});

test('no second answer from Jobber stops an offer', async () => {
  calendars = [[], null];
  await runAutopilot();
  assert.deepEqual(sent, []);
  assert.equal(savedLead().auto?.log.at(-1)?.note, FLAW);
});

test('a time that was never free stops the lead before the second read', async () => {
  answer = { reply: 'I can come Tuesday at 7 PM.', offers: [] };
  await runAutopilot();
  assert.deepEqual(steps, ['messages', 'jobber', 'ai']);
  assert.equal(savedLead().auto?.log.at(-1)?.note, FLAW);
});

test('a reply that says the visit is booked is not sent, with or without a schedule', async () => {
  const booked = 'ИИ написал, что визит назначен, ответ не отправлен.';
  answer = { reply: 'You\'re booked for Tuesday at 10 AM.', offers: OFFER.offers };
  await runAutopilot();
  assert.deepEqual(sent, []);
  assert.equal(savedLead().auto?.log.at(-1)?.note, booked);
  answer = { reply: 'It\'s booked, thank you!', offers: [] };
  calendars = [null];
  await tryFirstReply('production', '1');
  assert.equal(savedLead().trial?.silent, booked);
});

test('a reply without times needs no second read', async () => {
  answer = PLAIN;
  await runAutopilot();
  assert.deepEqual(sent, [PLAIN.reply]);
  assert.equal(steps.filter((s) => s === 'jobber').length, 1);
});

test('with Jobber down replies work as before', async () => {
  answer = PLAIN;
  calendars = [null];
  await runAutopilot();
  assert.deepEqual(sent, [PLAIN.reply]);
  assert.match(question.system, /TIME: You can't see the owner's calendar\. Never say a time is free or booked unless the owner's wish gives it\./);
  assert.doesNotMatch(question.system + question.text, /free_times/);
});

test('trial mode reads the calendar once and sends nothing', async () => {
  await tryFirstReply('production', '1');
  assert.deepEqual(steps, ['jobber', 'ai']);
  assert.equal(savedLead().trial?.reply, OFFER.reply);
  calendars = [[visit]];
  save('thumbtack.json', { leads: [{ ...savedLead(), trial: undefined }], reviews: [], lastEventAt: '' });
  await tryFirstReply('production', '1');
  assert.equal(savedLead().trial?.silent, FLAW);
});

test('a draft with a flaw is kept, with a warning', async () => {
  const WRONG_TIME = 'ИИ назвал время, которого нет среди свободных. Проверьте его.';
  const BOOKED = 'ИИ написал, что визит назначен. Проверьте это.';
  const slots: Slot[] = [{ start: Date.parse('2026-12-29T10:00:00-05:00'), end: Date.parse('2026-12-29T12:00:00-05:00') }];
  const draft = (list: Slot[] | null) => draftReply(savedLead(), emptyRules(), DEFAULT_MODEL, '', '', list);
  assert.deepEqual(await draft(slots), { reply: OFFER.reply, russian: 'Перевод' });
  assert.match(question.text, /It is Saturday, December 26, 2026 at 12:00\sPM in New York\./);
  assert.deepEqual(await draft([]), { reply: OFFER.reply, russian: 'Перевод', warning: WRONG_TIME });
  assert.match(question.text, /"free_times": \[\]/);
  // Not checked without a schedule: the owner's wish may name a time, and the owner reads the draft.
  assert.deepEqual(await draft(null), { reply: OFFER.reply, russian: 'Перевод' });
  assert.match(question.text, /<\/lead>\n\nWrite the next reply to this customer\.$/);
  answer = { reply: 'You\'re booked for Tuesday at 11 AM.', offers: [] };
  assert.equal((await draft(slots)).warning, `${WRONG_TIME} ${BOOKED}`);
  assert.equal((await draft(null)).warning, BOOKED);
});
