import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNewRequest, untranslated, untranslatedDetails, type Lead, type Message } from './leads';
import { emptyRules, RULE_MAX, withRule } from './rules';
import { findInLead } from './search';

const at = (minute: number) => new Date(Date.UTC(2027, 0, 2, 12, minute)).toISOString();
const msg = (id: string, from: Message['from'], text: string, ru?: string): Message => ({ id, from, text, ru, sentAt: at(Number(id)), attachments: [] });
const lead = (change: Partial<Lead> = {}): Lead => ({
  id: '1', name: 'Ann Lee', phone: '(555) 010-4477', category: 'TV Mounting', description: 'Mount a TV', address: 'Brooklyn, NY', details: [], times: [], attachments: [],
  estimate: '', leadPrice: '', createdAt: at(0), messages: [], status: 'open', answeredAt: '', ...change,
});

test('a chat is found by name, service and phone without a snippet', () => {
  assert.deepEqual(findInLead(lead(), 'ann'), {});
  assert.deepEqual(findInLead(lead(), 'mounting'), {});
  assert.deepEqual(findInLead(lead(), '010-44'), {});
  assert.equal(findInLead(lead(), 'plumbing'), null);
  assert.equal(findInLead(lead(), '  '), null);
});

test('a chat is found by a message and by its translation', () => {
  const l = lead({ messages: [msg('1', 'customer', 'The wall is brick', 'Стена кирпичная, ещё сырая')] });
  assert.deepEqual(findInLead(l, 'BRICK'), { snippet: 'The wall is brick' });
  assert.deepEqual(findInLead(l, 'еще сырая'), { snippet: 'Стена кирпичная, ещё сырая' });
});

test('the newest match is shown, cut at a word', () => {
  const long = 'Hello there, I have a question about the big old wardrobe in the hall';
  const l = lead({ messages: [msg('1', 'customer', 'wardrobe first'), msg('2', 'customer', long)] });
  const { snippet } = findInLead(l, 'wardrobe')!;
  assert.match(snippet!, /^…\S.*wardrobe in the hall$/);
  assert.ok(long.includes(` ${snippet!.slice(1)}`));
});

test('a number inside words is not taken for a phone', () => {
  assert.equal(findInLead(lead(), '447 shelves'), null);
});

test('a chat is found by the answers in the request', () => {
  const l = lead({ details: [{ question: 'Wall', answer: 'Drywall' }], detailsRu: { Drywall: 'Гипсокартон' } });
  assert.deepEqual(findInLead(l, 'гипсо'), { snippet: 'Гипсокартон' });
});

test('questions and answers wait for a translation once each, numbers never', () => {
  const details = [{ question: 'How many?', answer: '2' }, { question: 'ZIP', answer: '11217' }, { question: 'Again?', answer: 'Yes' }, { question: 'Sure?', answer: 'Yes' }];
  const l = lead({ description: '', details });
  assert.deepEqual(untranslatedDetails(l), ['How many?', 'ZIP', 'Again?', 'Yes', 'Sure?']);
  assert.equal(untranslated(l), 5);
  assert.equal(untranslated({ ...l, detailsRu: { 'How many?': 'а', ZIP: 'б', 'Again?': 'в', Yes: 'Да', 'Sure?': 'г' } }), 0);
});

test('a request is new until the business writes', () => {
  assert.equal(isNewRequest(lead({ messages: [msg('1', 'customer', 'Hi')] })), true);
  assert.equal(isNewRequest(lead({ messages: [msg('1', 'business', 'Hi'), msg('2', 'customer', 'Hello')] })), false);
});

test('a rule from a chat goes to the end of its list, once', () => {
  const rules = { ...emptyRules(), how: 'Be short.' };
  const one = withRule(rules, ' Не обещай\nскидок ')!;
  assert.equal(one.how, 'Be short.\n\nПРАВИЛА ИЗ ЧАТОВ:\n- Не обещай скидок');
  assert.equal(withRule(one, 'Не обещай скидок'), one);
  const below = { ...one, how: `${one.how}\n\nCLOSING: be polite.` };
  assert.equal(withRule(below, 'Спрашивай этаж')!.how, 'Be short.\n\nПРАВИЛА ИЗ ЧАТОВ:\n- Не обещай скидок\n- Спрашивай этаж\n\nCLOSING: be polite.');
  assert.equal(withRule({ ...rules, how: 'x'.repeat(RULE_MAX) }, 'Ещё'), null);
});
