import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEvent, emptyLeadData, markRead, newest, parseEvent, unreadCount, type Lead, type LeadEvent, type Message } from './leads';
import { deviceName, eventNotice, handoffNotice } from './notices';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 26, 12, minute)).toISOString();
const NOW = Date.parse(at(59));
const msg = (id: string, from: Message['from'], minute: number, text = id): Message => ({ id, from, text, sentAt: at(minute), attachments: [] });
const lead = (change: Partial<Lead> = {}): Lead => ({
  id: '1', name: 'Ann', phone: '', category: 'TV Mounting', description: 'Mount a TV', address: '', details: [], times: [], attachments: [],
  estimate: '', leadPrice: '', createdAt: at(0), messages: [], status: 'open', answeredAt: '', ...change,
});

test('a new request is unread until opened', () => {
  const l = lead();
  assert.equal(unreadCount(l), 1);
  assert.equal(unreadCount(markRead(l, newest(l))), 0);
});

test('every new customer message counts, and later ones after reading', () => {
  const l = lead({ messages: [msg('a', 'customer', 1), msg('b', 'customer', 2)] });
  assert.equal(unreadCount(l), 2);
  const read = markRead(l, at(2));
  assert.equal(unreadCount(read), 0);
  assert.equal(unreadCount({ ...read, messages: [...read.messages, msg('c', 'customer', 3)] }), 1);
});

test('a message the page did not show yet stays unread', () => {
  const l = lead({ messages: [msg('a', 'customer', 1), msg('b', 'customer', 2)] });
  assert.equal(unreadCount(markRead(l, at(1))), 1);
});

test('reading never goes back, nor ahead of what is there', () => {
  const l = lead({ readAt: at(5), messages: [msg('a', 'customer', 1)] });
  assert.equal(markRead(l, at(1)).readAt, at(5));
  assert.equal(markRead(lead(), at(50)).readAt, at(0));
});

test('an own answer means the chat is known, an answer by the AI does not', () => {
  const messages = [msg('a', 'customer', 1), msg('b', 'business', 2)];
  assert.equal(unreadCount(lead({ messages })), 0);
  const auto = { replies: 1, followUps: 0, seen: ['a'], sent: [{ id: 'b', text: 'b' }], log: [] };
  assert.equal(unreadCount(lead({ messages, auto })), 1);
});

test('a chat can be put back among the unread ones, and handing over makes it unread', () => {
  const read = markRead(lead(), at(0));
  assert.equal(unreadCount({ ...read, markedUnread: true }), 1);
  assert.equal(unreadCount(markRead({ ...read, markedUnread: true }, at(0))), 0);
  const handed = { ...read, auto: { replies: 2, followUps: 0, seen: [], sent: [], stopped: true, handoffAt: at(9), log: [{ at: at(9), kind: 'stopped' as const, note: 'Просит скидку.' }] } };
  assert.equal(unreadCount(handed), 1);
  assert.match(handoffNotice(handed)!.body, /Нужен ваш ответ. Просит скидку./);
  assert.equal(handoffNotice(markRead(handed, at(9))), null);
});

test('a repeated lead event keeps what was read', () => {
  const event = parseEvent({ event: { eventType: 'NegotiationCreatedV4' }, data: { negotiationID: '1', createdAt: at(0), customer: { firstName: 'Ann' }, request: {} } }, at(0))!;
  const data = applyEvent(emptyLeadData(), event, at(0));
  const again = applyEvent({ ...data, leads: [markRead(data.leads[0], at(0))] }, event, at(1));
  assert.equal(unreadCount(again.leads[0]), 0);
});

const message = (m: Message): LeadEvent => ({ kind: 'message', leadId: '1', name: 'Ann', message: m });

test('notifications tell about new things only', () => {
  const l = lead({ messages: [msg('a', 'customer', 5, 'Hello  there')] });
  assert.deepEqual(eventNotice(message(l.messages[0]), l, NOW), { key: 'message:a', title: 'Ann', body: 'Hello there', tag: '1', url: '/admin/leads?lead=1' });
  assert.match(eventNotice({ kind: 'lead', lead: l }, l, NOW)!.body, /^Новая заявка: TV Mounting. Mount a TV$/);
  assert.equal(eventNotice(message(msg('b', 'business', 6)), l, NOW), null);
  assert.equal(eventNotice(message(l.messages[0]), markRead(l, at(5)), NOW), null, 'already read');
  assert.equal(eventNotice(message(l.messages[0]), l, NOW + 25 * 3600_000), null, 'old news');
  const repeat = msg('c', 'customer', 0, 'Mount a TV');
  assert.equal(eventNotice(message(repeat), lead({ messages: [repeat] }), NOW), null, 'the request again');
  assert.equal(eventNotice(message(l.messages[0]), undefined, NOW), null);
});

test('a long message is cut without breaking an emoji', () => {
  const m = msg('a', 'customer', 5, '😀'.repeat(400));
  const { body } = eventNotice(message(m), lead({ messages: [m] }), NOW)!;
  assert.equal([...body].length, 180);
  assert.ok(body.isWellFormed());
});

test('device names', () => {
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Safari/604.1'), 'iPhone');
  assert.equal(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140 Safari/537.36'), 'Mac, Chrome');
});
