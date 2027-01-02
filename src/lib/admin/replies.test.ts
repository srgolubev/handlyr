import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';
import { jar } from '../../../scripts/testCookies';
import type { Booking, Lead } from './leads';
import { DEFAULT_MODEL } from './aiModels';
import { emptyRules } from './rules';
import { DEFAULT_SCHEDULE } from './schedule';
import type { Slot } from './slots';

// Free times from Jobber to the customer, with fake Jobber, Thumbtack and Claude.

const dir = mkdtempSync(path.join(tmpdir(), 'replies-'));
Object.assign(process.env, {
  ADMIN_PASSWORD_HASH: `${'0'.repeat(32)}:${'0'.repeat(128)}`,
  ADMIN_DATA_DIR: dir, ANTHROPIC_API_KEY: 'test-key', THUMBTACK_CLIENT_ID: 'test-id', THUMBTACK_CLIENT_SECRET: 'test-secret',
  JOBBER_CLIENT_ID: 'test-id', JOBBER_CLIENT_SECRET: 'test-secret', JOBBER_API_VERSION: '2000-01-01',
});

let runAutopilot: typeof import('./autopilot').runAutopilot;
let tryFirstReply: typeof import('./trial').tryFirstReply;
let draftReply: typeof import('./draft').draftReply;
let replyIdeas: typeof import('./draft').replyIdeas;
let translateNext: typeof import('./translate').translateNext;
let sendMessage: typeof import('./thumbtackApi').sendMessage;
before(async () => {
  ({ runAutopilot } = await import('./autopilot'));
  ({ tryFirstReply } = await import('./trial'));
  ({ draftReply, replyIdeas } = await import('./draft'));
  ({ translateNext } = await import('./translate'));
  ({ sendMessage } = await import('./thumbtackApi'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const FLAW = 'ИИ назвал время, которого нет среди свободных, ответ не отправлен.';
/** A Saturday noon in New York. */
const NOW = Date.parse('2026-12-26T12:00:00-05:00');
const file = (name: string) => path.join(dir, name);
const save = (name: string, value: object) => writeFileSync(file(name), JSON.stringify(value));
const switchOffers = (autoOffers: boolean) => save('schedule.json', { ...DEFAULT_SCHEDULE, autoOffers });
const savedLead = (): Lead => JSON.parse(readFileSync(file('thumbtack.json'), 'utf8')).leads[0];

type Answer = { reply: string; russian: string; offers: string[]; job_clear: boolean; finished?: boolean };
const OFFER: Answer = { reply: 'I can come {times}. Does that work?', russian: 'Могу приехать: {times}. Подходит?', offers: ['2026-12-29T10:00'], job_clear: true };
const SENT = 'I can come Tuesday, December 29 at 10:00 AM. Does that work?';
const SENT_RU = 'Могу приехать: вторник, 29 декабря, 10:00. Подходит?';
const PLAIN: Answer = { reply: 'What size is the shelf?', russian: 'Перевод', offers: [], job_clear: false };

let answer: Answer;
/** What Jobber says to each read: visits, or null when it's down. */
let calendars: (object[] | null)[];
/** Runs while Jobber answers. */
let onCalendar: () => void;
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
  [answer, calendars, steps, sent, onCalendar] = [OFFER, [[], []], [], [], () => {}];
  const tokens = { access: 'access', refresh: 'refresh', expiresAt: Date.parse('2100-01-01') };
  save('jobber-tokens.json', tokens);
  save('thumbtack-tokens.json', tokens);
  switchOffers(true);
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
      onCalendar();
      const nodes = calendars.shift();
      return nodes ? Response.json({ data: { scheduledItems: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } } }) : new Response('', { status: 503 });
    }
    if (url.startsWith('https://api.anthropic.com/')) {
      steps.push('ai');
      question = { system: body.system, text: body.messages[0].content.at(-1).text, schema: body.output_config.format.schema };
      const text = JSON.stringify({ send: true, finished: false, reason: '', ...answer });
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
  assert.deepEqual(sent, [SENT]);
  assert.equal(savedLead().messages[0].ru, SENT_RU);
  assert.deepEqual(steps, ['messages', 'jobber', 'ai', 'messages', 'jobber', 'send']);
  assert.match(question.text, /"free_times": \[\s*\{\s*"id": "2026-12-26T15:00",\s*"label": "Saturday, December 26, 3:00 PM"/);
  assert.match(question.system, /TIME: "free_times" lists the only visit start times that are free/);
  assert.match(question.system, /only when the job is completely clear/);
  assert.match(question.system, /NATURAL: [\s\S]*HONESTY:/);
  assert.doesNotMatch(question.system, /You can't see the owner's calendar/);
  assert.ok(question.schema.required.includes('offers') && question.schema.required.includes('job_clear'));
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
  answer = { ...PLAIN, reply: 'I can come Tuesday at 7 PM.' };
  await runAutopilot();
  assert.deepEqual(steps, ['messages', 'jobber', 'ai']);
  assert.equal(savedLead().auto?.log.at(-1)?.note, FLAW);
});

test('a reply that says the visit is booked is not sent, with or without a schedule', async () => {
  const booked = 'ИИ написал, что визит назначен, ответ не отправлен.';
  answer = { ...PLAIN, reply: 'You\'re booked, thank you!' };
  await runAutopilot();
  assert.deepEqual(sent, []);
  assert.equal(savedLead().auto?.log.at(-1)?.note, booked);
  calendars = [null];
  await tryFirstReply('production', '1');
  assert.equal(savedLead().trial?.silent, booked);
});

test('an unclear job gets no offer', async () => {
  answer = { ...OFFER, job_clear: false };
  await runAutopilot();
  assert.deepEqual(sent, []);
  assert.equal(savedLead().auto?.log.at(-1)?.note, 'ИИ предложил время, хотя работа ещё не ясна, ответ не отправлен.');
});

test('a message from the customer during the second read puts the reply off', async () => {
  onCalendar = () => {
    if (steps.filter((s) => s === 'jobber').length < 2) return;
    const lead = savedLead();
    save('thumbtack.json', { leads: [{ ...lead, messages: [{ id: 'new', from: 'customer', text: 'Tuesday is bad', sentAt: now(), attachments: [] }] }], reviews: [], lastEventAt: '' });
  };
  await runAutopilot();
  assert.deepEqual(sent, []);
  const { auto } = savedLead();
  assert.ok(!auto?.stopped && !auto?.sending);
  assert.equal(auto?.replyAt, new Date(NOW + 30_000).toISOString());
});

test('a reminder never offers a time', async () => {
  const lead = savedLead();
  const reminder = () => save('thumbtack.json', { leads: [{ ...lead, auto: { ...lead.auto, replyAt: undefined, followUpAt: now() } }], reviews: [], lastEventAt: '' });
  reminder();
  answer = PLAIN;
  await runAutopilot();
  assert.deepEqual(steps, ['messages', 'ai', 'messages', 'send']);
  assert.match(question.text, /Don't name a visit time or mention any other day or time\./);
  assert.doesNotMatch(question.system + question.text, /free_times/);
  reminder();
  answer = OFFER;
  sent = [];
  await runAutopilot();
  assert.deepEqual(sent, []);
  assert.equal(savedLead().auto?.log.at(-1)?.note, FLAW);
});

test('reminders ask one easy question, and the second is told it is the last', async () => {
  const lead = savedLead();
  for (const followUps of [0, 1]) {
    save('thumbtack.json', { leads: [{ ...lead, auto: { ...lead.auto, followUps, replyAt: undefined, followUpAt: now() } }], reviews: [], lastEventAt: '' });
    answer = { ...PLAIN, reply: 'No need to look up the model. Are mornings or afternoons better for you?' };
    sent = [];
    await runAutopilot();
    assert.deepEqual(sent, [answer.reply]);
    assert.match(question.text, /end with one specific question/);
    assert.equal(question.text.includes('this is the last'), followUps === 1);
  }
});

test('a draft and ideas are a reminder only when we wrote last and no visit is scheduled', async () => {
  const from = (who: 'customer' | 'business'): Lead => ({ ...savedLead(), messages: [{ id: 'm1', from: who, text: 'Hello', sentAt: now(), attachments: [] }] });
  const isReminder = () => question.text.includes('The business wrote last.');
  const draft = (lead: Lead, current = '') => draftReply(lead, emptyRules(), DEFAULT_MODEL, '', current, null);
  answer = PLAIN;
  await draft(from('business'));
  assert.ok(isReminder());
  await draft(from('customer'));
  assert.ok(!isReminder());
  await draft({ ...from('business'), status: 'booked' });
  assert.ok(!isReminder());
  await draft(from('business'), 'My own text');
  assert.ok(!isReminder());
  answer = { first: { title: 'Вопрос', ...PLAIN } } as unknown as Answer;
  await replyIdeas(from('business'), emptyRules(), DEFAULT_MODEL, [], null);
  assert.ok(isReminder());
  assert.match(question.text, /Each of the three asks a different question\.\n\nWrite the three replies/);
});

const HOUR = 3600_000;
const at = (ms: number) => new Date(NOW + ms).toISOString();
const say = (from: 'customer' | 'business', text: string, ms: number) => ({ id: `${from}${ms}`, from, text, sentAt: at(ms), attachments: [] });
const put = (lead: Lead) => save('thumbtack.json', { leads: [lead], reviews: [], lastEventAt: '' });

test('after the owner writes the AI only reminds, twice at most', async () => {
  const { updateLead } = await import('./leadStore');
  const { planReply } = await import('./autopilot');
  const lead = savedLead();
  // Also when the AI had already handed the chat over.
  put({ ...lead, auto: { ...lead.auto!, replyAt: undefined, stopped: true, handoffAt: now() } });
  await updateLead('production', '1', { answered: true, wrote: true, messages: [say('business', 'Does Tuesday work?', 0)] });
  assert.equal(savedLead().auto?.followUpAt, at(2 * HOUR));
  assert.ok(!savedLead().auto?.stopped && !savedLead().auto?.handoffAt);
  answer = { ...PLAIN, reply: 'Does that time still work for you?' };
  await runAutopilot();
  assert.deepEqual(sent, []);
  mock.timers.setTime(NOW + 2 * HOUR);
  await runAutopilot();
  assert.deepEqual(sent, [answer.reply]);
  assert.match(question.text, /The owner has written in this chat in person/);
  // The customer answers: that is for the owner.
  const event = { kind: 'message', leadId: '1', name: '', message: say('customer', 'Yes', 3 * HOUR) } as const;
  const { saveEvent } = await import('./leadStore');
  await saveEvent('production', event);
  await planReply('production', event);
  mock.timers.setTime(NOW + 30 * HOUR);
  await runAutopilot();
  assert.equal(sent.length, 1);
  // The second reminder is the last, also if the owner writes again.
  await updateLead('production', '1', { answered: true, wrote: true, messages: [say('business', 'What is the address?', 30 * HOUR)] });
  assert.equal(savedLead().auto?.followUpAt, at(32 * HOUR));
  mock.timers.setTime(NOW + 32 * HOUR);
  await runAutopilot();
  assert.equal(sent.length, 2);
  assert.match(question.text, /this is the last/);
  assert.equal(savedLead().auto?.followUpAt, undefined);
  await updateLead('production', '1', { answered: true, wrote: true, messages: [say('business', 'Hello?', 33 * HOUR)] });
  assert.ok(savedLead().auto?.stopped);
});

test('no reminder after the owner when the AI was switched off, a visit is booked or the chat is marked answered', async () => {
  const { updateLead } = await import('./leadStore');
  const lead = savedLead();
  const message = say('business', 'Does Tuesday work?', 0);
  for (const other of [{ auto: { ...lead.auto!, stopped: true, off: true as const } }, { status: 'booked' as const }, { booking: { at: now() } }]) {
    put({ ...lead, ...other });
    await updateLead('production', '1', { answered: true, wrote: true, messages: [message] });
    assert.ok(savedLead().auto?.stopped);
  }
  put(lead);
  await updateLead('production', '1', { answered: true });
  assert.ok(savedLead().auto?.stopped);
});

test('a message from the Thumbtack app also leaves only reminders, and silence of the AI needs no owner', async () => {
  const { planReply } = await import('./autopilot');
  const lead = savedLead();
  const message = say('business', 'No, I have no COI', 0);
  put({ ...lead, messages: [message] });
  await planReply('production', { kind: 'message', leadId: '1', name: '', message });
  assert.ok(savedLead().auto?.remindOnly);
  // Found only when a planned reply came due.
  put({ ...lead, messages: [message] });
  await runAutopilot();
  assert.deepEqual([sent, savedLead().auto?.followUpAt], [[], at(2 * HOUR)]);
  mock.timers.setTime(NOW + 2 * HOUR);
  answer = { ...PLAIN, send: false, finished: true, reason: 'Напоминать не о чем.' } as Answer;
  await runAutopilot();
  assert.deepEqual(sent, []);
  assert.ok(savedLead().auto?.stopped && !savedLead().auto?.handoffAt);
  // Our own message coming back doesn't look like the owner's.
  put({ ...lead, messages: [message], auto: { ...lead.auto!, sent: [{ id: message.id, text: message.text }] } });
  await planReply('production', { kind: 'message', leadId: '1', name: '', message });
  assert.ok(!savedLead().auto?.remindOnly);
});

test('the owner writing while a reminder is being written puts it off', async () => {
  const lead = savedLead();
  put({ ...lead, messages: [say('business', 'Does Tuesday work?', -2 * HOUR)], auto: { ...lead.auto!, replyAt: undefined, remindOnly: true, followUpAt: now() } });
  const fake = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const response = await fake(input, init);
    if (String(input instanceof Request ? input.url : input).startsWith('https://api.anthropic.com/')) {
      const l = savedLead();
      put({ ...l, messages: [...l.messages, say('business', 'Or Friday?', 0)] });
    }
    return response;
  };
  answer = PLAIN;
  await runAutopilot();
  assert.deepEqual([sent, savedLead().auto?.followUpAt], [[], at(2 * HOUR)]);
});

test('a reply without offers needs no second read', async () => {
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

test('with the switch off automatic replies are what they were before offers', async () => {
  // Of the question as commit 8dcd63a asked it, without the later rules on repeating the request and easy questions; the reminder as rewritten on 2027-01-02. Meant to change only when the prompts without offers do.
  const BEFORE = { reply: '2e07f9c8c59c7a78', followup: '70273c2fe0af5ed0' };
  switchOffers(false);
  const lead = savedLead();
  const asked: Record<string, string> = {};
  for (const [kind, due] of [['reply', { replyAt: now() }], ['followup', { replyAt: undefined, followUpAt: now() }]] as const) {
    for (const reply of ['Thanks for reaching out today! What size is the TV?', 'Got it, tomorrow at 10 AM. Let me confirm my schedule first.', 'You\'re booked {for} Friday.']) {
      save('thumbtack.json', { leads: [{ ...lead, auto: { ...lead.auto, ...due } }], reviews: [], lastEventAt: '' });
      [answer, sent, steps] = [{ reply, russian: 'Перевод' } as Answer, [], []];
      await runAutopilot();
      assert.deepEqual(sent, [reply]);
      assert.deepEqual(steps, ['messages', 'ai', 'messages', 'send']);
    }
    const system = question.system.replace(/NATURAL: [\s\S]*?(?=HONESTY:)/, '');
    assert.notEqual(system, question.system);
    asked[kind] = createHash('sha256').update(JSON.stringify({ ...question, system })).digest('hex').slice(0, 16);
  }
  assert.deepEqual(asked, BEFORE);
});

test('with the switch on the checks run without a calendar too', async () => {
  calendars = [null];
  answer = { ...PLAIN, reply: 'I can come tomorrow at 10 AM.' };
  await runAutopilot();
  assert.deepEqual(sent, []);
  assert.equal(savedLead().auto?.log.at(-1)?.note, FLAW);
  assert.match(question.system, /You can't see the owner's calendar.* While you ask about the job, don't mention a day or time/);
});

test('switching offers off while the AI writes stops the lead', async () => {
  onCalendar = () => { if (steps.includes('ai')) switchOffers(false); };
  await runAutopilot();
  assert.deepEqual(sent, []);
  assert.equal(savedLead().auto?.log.at(-1)?.note, 'Предложения времени в автоответах выключены, ответ не отправлен.');
});

test('a message with a literal {times} is never sent', async () => {
  await assert.rejects(sendMessage('production', '1', 'I can come {times}.'), { message: 'В тексте осталась пометка {times}. Впишите время или удалите её.' });
  assert.deepEqual([sent, steps], [[], []]);
});

test('trial mode reads the calendar once and sends nothing', async () => {
  switchOffers(false); // Only for automatic replies.
  await tryFirstReply('production', '1');
  assert.deepEqual(steps, ['jobber', 'ai']);
  assert.deepEqual([savedLead().trial?.reply, savedLead().trial?.russian], [SENT, SENT_RU]);
  calendars = [[visit]];
  save('thumbtack.json', { leads: [{ ...savedLead(), trial: undefined }], reviews: [], lastEventAt: '' });
  await tryFirstReply('production', '1');
  assert.equal(savedLead().trial?.silent, FLAW);
});

/** Asks for a draft as the chat does. */
async function askDraft(): Promise<{ warning?: string; noSchedule?: true }> {
  const { startSession } = await import('./auth');
  const { POST } = await import('../../app/api/admin/leads/[id]/draft/route');
  jar.clear();
  await startSession();
  const req = new Request('http://localhost/api/admin/leads/1/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return (await POST(req, { params: Promise.resolve({ id: '1' }) })).json();
}

test('a draft knows the booked visit only while Jobber has it', async () => {
  const [start, end] = ['2026-12-29T15:00:00.000Z', '2026-12-29T17:00:00.000Z'];
  const booking: Booking = { at: now(), visitId: 'visit-1', start, end, message: 'sent' };
  const inJobber = { ...visit, id: 'visit-1', startAt: '2026-12-29T15:00:00Z', endAt: '2026-12-29T17:00:00Z' };
  const draft = (change: Partial<Lead>, calendar: object[] | null) => {
    save('thumbtack.json', { leads: [{ ...savedLead(), booking: undefined, ...change }], reviews: [], lastEventAt: '' });
    [calendars, steps] = [[calendar], []];
    return askDraft();
  };
  answer = { ...PLAIN, reply: 'You\'re confirmed for Tuesday, December 29 at 10 AM.' };
  assert.equal((await draft({ status: 'booked', booking }, [inJobber])).warning, undefined);
  assert.deepEqual(steps, ['jobber', 'ai']);
  assert.match(question.text, /"booked_visit": \{\s*"day": "Tuesday, December 29",\s*"start": "10:00.AM",\s*"end": "12:00.PM"\s*\}/);
  assert.match(question.system, /already scheduled and confirmed with this customer/);
  assert.doesNotMatch(question.text, /"id": "2026-12-29T10:00"/); // its own time is busy

  // The customer hasn't been told, or it isn't known.
  for (const message of [undefined, 'sending', 'unknown'] as const) {
    answer = { ...PLAIN, reply: 'You\'re confirmed for Tuesday, December 29 at 10 AM.' };
    assert.equal((await draft({ status: 'booked', booking: { ...booking, message } }, [inJobber])).warning, 'ИИ написал, что визит назначен. Проверьте это.');
    assert.match(question.text, /"booked_visit"/);
    assert.match(question.system, /customer hasn't been told/);
    assert.doesNotMatch(question.system, /confirmed with this customer/);
    answer = { ...PLAIN, reply: 'Does Tuesday, December 29 at 10 AM work?' };
    assert.equal((await draft({ status: 'booked', booking: { ...booking, message } }, [inJobber])).warning, undefined);
  }

  answer = { ...PLAIN, reply: 'You\'re confirmed for Tuesday, December 29 at 10 AM.' };
  const past = { start: '2026-12-26T14:00:00.000Z', end: '2026-12-26T16:00:00.000Z' };
  const cases: [string, Partial<Lead>, object[] | null][] = [
    ['cancelled', { status: 'booked', booking }, []],
    ['another visit at its time', { status: 'booked', booking }, [{ ...inJobber, id: 'visit-2' }]],
    ['moved', { status: 'booked', booking }, [{ ...inJobber, startAt: '2026-12-30T15:00:00Z', endAt: '2026-12-30T17:00:00Z' }]],
    ['longer', { status: 'booked', booking }, [{ ...inJobber, endAt: '2026-12-29T18:00:00Z' }]],
    ['without an end', { status: 'booked', booking }, [{ ...inJobber, endAt: null }]],
    ['not read', { status: 'booked', booking }, null],
    ['not booked any more', { status: 'open', booking }, [inJobber]],
    ['over', { status: 'booked', booking: { ...booking, ...past } }, [{ ...inJobber, startAt: past.start, endAt: past.end }]],
    ['never booked here', { status: 'booked' }, [inJobber]],
  ];
  for (const [why, change, calendar] of cases) {
    assert.ok((await draft(change, calendar)).warning, why);
    assert.doesNotMatch(question.system + question.text, /booked_visit/, why);
  }
});

test('a draft says that times are missing, also after the Jobber sign-in ended', async () => {
  answer = PLAIN;
  const noSchedule = async () => (await askDraft()).noSchedule;
  calendars = [[], null];
  assert.deepEqual([await noSchedule(), await noSchedule()], [undefined, true]);
  save('jobber-tokens.json', { access: '', refresh: '', expiresAt: 0, ended: true });
  assert.deepEqual([await noSchedule(), await noSchedule()], [true, true]);
  save('jobber-tokens.json', { access: '', refresh: '', expiresAt: 0 }); // never signed in
  assert.equal(await noSchedule(), undefined);
});

test('a draft says that times are missing once Jobber refuses to renew the sign-in', async () => {
  answer = PLAIN;
  save('jobber-tokens.json', { access: 'access', refresh: 'refresh', expiresAt: 0 });
  const rest = globalThis.fetch;
  let refreshes = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input) !== 'https://api.getjobber.com/api/oauth/token') return rest(input, init);
    refreshes++;
    return new Response('', { status: 401 });
  };
  const { jobberEnded, jobberReady } = await import('./jobberApi');
  assert.equal((await askDraft()).noSchedule, true);
  assert.deepEqual([await jobberEnded(), await jobberReady()], [true, false]);
  assert.equal((await askDraft()).noSchedule, true);
  assert.equal(refreshes, 1); // the calendar isn't asked for again
});

test('a draft with a flaw is kept, with a warning', async () => {
  const WRONG_TIME = 'ИИ назвал время, которого нет среди свободных. Проверьте его.';
  const BOOKED = 'ИИ написал, что визит назначен. Проверьте это.';
  const slots: Slot[] = [{ start: Date.parse('2026-12-29T10:00:00-05:00'), end: Date.parse('2026-12-29T12:00:00-05:00') }];
  const draft = (list: Slot[] | null) => draftReply(savedLead(), emptyRules(), DEFAULT_MODEL, '', '', list);
  answer = { ...OFFER, job_clear: false };
  assert.deepEqual(await draft(slots), { reply: SENT, russian: SENT_RU });
  assert.match(question.text, /It is Saturday, December 26, 2026 at 12:00\sPM in New York\./);
  assert.ok(!question.schema.required.includes('job_clear'));
  assert.doesNotMatch(question.system, /completely clear/);
  answer = { ...OFFER, reply: 'I can come {times} or Friday at 9 AM.' };
  assert.deepEqual(await draft(slots), { reply: 'I can come Tuesday, December 29 at 10:00 AM or Friday at 9 AM.', russian: SENT_RU, warning: WRONG_TIME });
  answer = { ...PLAIN, reply: 'You\'re booked. See you Tuesday at 11 AM.' };
  assert.equal((await draft(slots)).warning, `${WRONG_TIME} ${BOOKED}`);
  assert.match(question.text, /"free_times": \[/);
  // Without a schedule the owner's wish may name a time.
  answer = { ...PLAIN, reply: 'I can come Tuesday at 11 AM.' };
  assert.deepEqual(await draft(null), { reply: answer.reply, russian: 'Перевод' });
  assert.match(question.text, /<\/lead>\n\nWrite the next reply to this customer\.$/);
});

test('a few replies to choose from, checked one by one', async () => {
  const slots: Slot[] = [{ start: Date.parse('2026-12-29T10:00:00-05:00'), end: Date.parse('2026-12-29T12:00:00-05:00') }];
  const idea = (title: string, a: Answer) => ({ title, reply: a.reply, russian: a.russian, offers: a.offers });
  const give = (first?: unknown, second?: unknown, third?: unknown) => { answer = { first, second, third } as unknown as Answer; };
  const ideas = (seen: string[] = []) => replyIdeas(savedLead(), emptyRules(), DEFAULT_MODEL, seen, slots);
  give(idea('Предложить визит', OFFER), idea('Уточнить размер', PLAIN), idea('Время', { ...PLAIN, reply: 'I can come Friday at 9 AM.' }));
  assert.deepEqual(await ideas(), [
    { title: 'Предложить визит', reply: SENT, russian: SENT_RU },
    { title: 'Уточнить размер', reply: PLAIN.reply, russian: 'Перевод' },
    { title: 'Время', reply: 'I can come Friday at 9 AM.', russian: 'Перевод', warning: 'ИИ назвал время, которого нет среди свободных. Проверьте его.' },
  ]);
  assert.deepEqual(question.schema.required, ['first', 'second', 'third']);
  assert.match(question.system, /Always write all three/);
  assert.doesNotMatch(question.system, /Return two fields/);
  assert.match(question.system, /NATURAL: [\s\S]*HONESTY:/);
  assert.doesNotMatch(question.text, /already_seen/);
  await ideas(['Old reply']);
  assert.match(question.text, /<already_seen>\n\[\n "Old reply"\n\]\n<\/already_seen>/);
  // Nothing more to say, or the same again.
  give(idea('Попрощаться', PLAIN), idea('Повтор', PLAIN), idea('', { ...PLAIN, reply: ' ' }));
  assert.equal((await ideas()).length, 1);
  give('nonsense');
  await assert.rejects(ideas(), /ИИ не смог/);
});

test('the address and phone in our confirmation are not given to the AI', async () => {
  const text = 'Your appointment is confirmed.\n\nDate: Tuesday, December 29\nTime: 10 AM\nAddress: 5 Example St, Testville, NY 11201\nPhone: (212) 555-0142';
  const lead: Lead = { ...savedLead(), description: '', messages: [{ id: 'm1', from: 'business', text, sentAt: now(), attachments: [] }] };
  const isClean = () => assert.doesNotMatch(question.text, /5 Example St|555-0142/);
  await draftReply(lead, emptyRules(), DEFAULT_MODEL, '', '', null);
  assert.match(question.text, /Time: 10 AM/);
  isClean();
  answer = { translations: [{ id: '1', russian: 'Запись подтверждена.' }] } as unknown as Answer;
  assert.deepEqual(await translateNext(lead, DEFAULT_MODEL), { texts: { m1: 'Запись подтверждена.\nАдрес: 5 Example St, Testville, NY 11201\nТелефон: (212) 555-0142' }, details: {} });
  assert.match(question.text, /Time: 10 AM/);
  isClean();
});

test('questions and answers of the request are translated with the chat and kept by their text', async () => {
  const lead: Lead = { ...savedLead(), description: '', details: [{ question: 'Wall type', answer: 'Brick' }, { question: 'How many?', answer: '2' }], messages: [] };
  answer = { translations: [{ id: '1', russian: 'Тип стены' }, { id: '2', russian: 'Кирпич' }, { id: '3', russian: 'Сколько?' }] } as unknown as Answer;
  const done = await translateNext(lead, DEFAULT_MODEL);
  assert.deepEqual(done, { texts: {}, details: { 'Wall type': 'Тип стены', Brick: 'Кирпич', 'How many?': 'Сколько?' } });
  assert.equal(await translateNext({ ...lead, detailsRu: done!.details }, DEFAULT_MODEL), null);
});
