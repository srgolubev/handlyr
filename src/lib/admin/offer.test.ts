import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import type { Lead, Message } from './leads';
import { bookedFlaw, customerWords, namesTime, offerFlaw, slotList } from './offer';
import type { Slot } from './slots';

const FLAW = 'ИИ назвал время, которого нет среди свободных, ответ не отправлен.';
const at = (time: string) => Date.parse(`${time}-05:00`);
const slot = (time: string): Slot => ({ start: at(time), end: at(time) + 2 * 3600_000 });
/** Tuesday 10:00 and 13:00 are free. */
const FREE = [slot('2026-12-29T10:00'), slot('2026-12-29T13:00')];
const [TEN, ONE] = ['2026-12-29T10:00', '2026-12-29T13:00'];

type Args = [reply: string, offers: string[], customer?: string, slots?: Slot[] | null];
const check = ([reply, offers, customer = '', slots = FREE]: Args) => offerFlaw(reply, offers, slots, customer);
const ok = (...args: Args) => assert.equal(check(args), '', args[0]);
const bad = (...args: Args) => assert.equal(check(args), FLAW, args[0]);

const clock = (time: string) => { mock.timers.reset(); mock.timers.enable({ apis: ['Date'], now: at(time) }); };
beforeEach(() => clock('2026-12-26T12:00')); // Saturday

test('slots are listed by New York time', () => {
  assert.deepEqual(slotList([FREE[0], slot('2027-01-02T13:30')]), [
    { id: '2026-12-29T10:00', label: 'Tuesday, December 29, 10:00 AM' },
    { id: '2027-01-02T13:30', label: 'Saturday, January 2, 1:30 PM' },
  ]);
  assert.deepEqual(slotList([]), []);
});

test('only free times or the customer\'s own may be named', () => {
  ok('I can come Tuesday at 10 AM or 1 PM.', ['2026-12-29T10:00', '2026-12-29T13:00']);
  bad('I can come Tuesday at 11 AM.', []);
  bad('I can come Wednesday at 10 AM.', ['2026-12-29T10:00']);        // wrong day for the offer
  bad('I can come Tuesday between 4 and 5 PM.', []);                  // both ends of a range
  bad('How about Tuesday at noon?', []);
  bad('Tuesday at 10 AM works.', ['2026-12-30T10:00']);               // id not on the list
  ok('Got it, 5:30 PM. Let me confirm my schedule first.', [], 'Can you do 5:30pm?');
  bad('I can come Tuesday at 10 AM.', ['2026-12-29T10:00'], '', null); // no schedule, no offers
  ok('My rate is $69 per hour with a 2-hour minimum ($138).', []);
});

test('a free time needs its id, and three offers are the most', () => {
  bad('I can come Tuesday at 10 AM.', []);
  const four = ['10:00', '11:00', '12:00', '13:00'].map((t) => `2026-12-29T${t}`);
  bad('I can come Tuesday at 10 AM, 11 AM, 12 PM or 1 PM.', four, '', four.map(slot));
  ok('I can come Tuesday at 10 AM, 11 AM or noon.', four.slice(0, 3), '', four.map(slot));
});

test('clock times in any form are seen', () => {
  for (const time of [
    '11', '11:00', '11am', '11 a.m.', '11:30 AM', '10:30', '10.30', '1130 AM', 'eleven', 'ten thirty', '2 o’clock', 'noon', 'midday', '14:00',
    '3 in the afternoon', '10-11 AM', '10 or 11', '10 AM or 2 for the visit', '10 AM – 2 PM', 'half past 10', 'quarter to 1', '10 or 3 for the visit', '3ish',
  ]) bad(`I can come Tuesday at ${time}.`, [TEN]);
  bad('Tuesday, how about 3?', [TEN]);
  bad('Tuesday at 10 AM. Or 2 works too.', [TEN]);
  for (const time of ['10', '10:00', '10am', '10 a.m.', '10 o\'clock', 'ten', '10 in the morning', '1000 AM']) ok(`I can come Tuesday at ${time}.`, [TEN]);
  bad('I can come Tuesday at 1 AM.', [ONE]);
  ok('I can come Tuesday between 10 and 1.', [TEN, ONE]);
  ok('Tuesday at one works.', [ONE]);
});

test('other numbers are not clock times', () => {
  for (const text of [
    'If the job takes less than an hour, I charge $85 flat.', 'It usually takes 1-2 hours.', 'It takes from 2 to 4 hours.', 'About 30 minutes, 45 at most.',
    'Is it a 65 inch TV?', 'A 12" shelf or a 10-inch one?', 'I can mount 2 or 3 shelves.', 'I can help with all 3.', 'Is the wall 8x10 feet?',
    'Is it at 5 Example St?', 'Is it 12-34 Example Ave, Apt 2?', 'Is it on the 2nd floor?', 'Do you need two chairs and three tables put together?',
    'Which one works for you?', 'Is it a 6-drawer dresser?', 'Feel free to send photos today.', 'That is 100% fine, and 2.5 feet is enough.', 'Good morning! Please send a photo.', 'Do mornings or afternoons suit you?',
    'Is it needed by December 29?', 'I\'ll confirm today.',
  ]) {
    ok(text, []);
    ok(text, [], '', null);
  }
});

test('a bare number is a time only next to a day, a visit or another time', () => {
  for (const text of [
    'How many doors, 2 or 3?', 'Is it 2 or 3 shelves?', 'Do you have 4, or just 2?', 'Are there 3?', 'Got it, 2 doors and 1 window.',
    'Feel free to send photos. Is it 2 or 3?',
  ]) {
    ok(text, []);
    ok(text, [], '', null);
    assert.equal(namesTime(text), false, text);
  }
  for (const text of [
    'Would 3 work for you?', 'I can come, say, 3.', 'I\'m free, 2 or 3?', 'What time, 2 or 3?', 'Is 2 or 3 PM better?', 'At 3?', 'Around 3?', 'By 3?', '3ish?',
    'Tuesday: 2 or 3?', 'December 29, 3?',
  ]) {
    bad(text, []);
    bad(text, [], '', null);
  }
  bad('Tuesday at 10 AM.\n- 1\n- 3', [TEN, ONE]);
});

test('only the owner says that a visit is booked', () => {
  const booked = 'ИИ написал, что визит назначен, ответ не отправлен.';
  for (const text of [
    'You\'re booked for Tuesday at 10 AM.', 'Great, you’re booked!', 'It\'s booked.', 'You are all set for Tuesday.', 'You\'re all set, Tuesday at 10 AM.',
    'Confirmed for Tuesday at 10 AM.', 'Tuesday at 10 AM is confirmed.', 'Confirmed! Tuesday at 10 AM.', 'I\'ve scheduled you for Tuesday.', 'I have you down for 10 AM.', 'I\'ve reserved 10 AM for you.',
    'I\'ll put you on the schedule.', 'You\'re on the schedule.', 'Your visit on Tuesday is scheduled.', 'Your appointment has been confirmed.',
    'See you Tuesday!', 'See you tomorrow.', 'Great, see you then.', 'See you at 10.', 'Looking forward to seeing you on Tuesday.', 'I\'ll be there at 10 AM.',
    'If that works, you\'re booked.', 'I\'m not free Monday but you\'re booked for Tuesday.', 'We\'re on for Tuesday.',
  ]) assert.equal(bookedFlaw(text), booked, text);
  for (const text of [
    'Got it, tomorrow at 10 AM. Let me confirm my schedule first.', 'Got it. I\'ll confirm it shortly.', 'I\'ll message you once it\'s confirmed.', 'I can\'t confirm yet.',
    'It\'s not confirmed yet.', 'I\'ll let you know as soon as you\'re on the schedule.', 'I\'m fully booked today.', 'Tomorrow is booked, but Tuesday at 10 AM is free.',
    'That time is already booked.', 'I can see you Tuesday at 10 AM.', 'Is the delivery already scheduled?', 'Glad you\'re all set. Good luck!',
    'I can come Tuesday at 10 AM or 1 PM.', 'My rate is $69 per hour with a 2-hour minimum ($138).', 'Got it, Tuesday at 10 AM. I\'ll get that confirmed for you shortly.',
  ]) assert.equal(bookedFlaw(text), '', text);
});

test('each time belongs to its own day', () => {
  const slots = [slot('2026-12-29T10:00'), slot('2026-12-30T13:00')];
  const ids = ['2026-12-29T10:00', '2026-12-30T13:00'];
  ok('I can come Tuesday at 10 AM or Wednesday at 1 PM.', ids, '', slots);
  ok('Does 10 AM Tuesday or 1 PM on Wednesday work?', ids, '', slots);
  ok('I\'m free:\n- Tuesday, December 29 at 10 AM\n- Wednesday, December 30 at 1 PM', ids, '', slots);
  bad('I can come Tuesday at 1 PM or Wednesday at 10 AM.', ids, '', slots);
  bad('Does 1 PM Tuesday or 10 AM Wednesday work?', ids, '', slots);
  bad('Tuesday at 10 AM. Wednesday also works.', [TEN]);
  bad('I can come Tuesday or Wednesday at 1 PM.', ids, '', slots);
  bad('I can come at 10 AM on Tuesday or Wednesday.', ids, '', slots);
  ok('Tomorrow is full, but 10 AM on Tuesday is free.', [TEN], 'Can you come tomorrow?');
});

test('dates must fit the offer', () => {
  ok('I can come Tuesday, December 29th, at 10 AM.', [TEN]);
  ok('I can come Tuesday (12/29) at 10 AM.', [TEN]);
  bad('I can come Tuesday, December 30 at 10 AM.', [TEN]);
  bad('I can come Tuesday the 30th at 10 AM.', [TEN]);
  bad('I can come at 10 AM.', [TEN]); // no day at all
  const later = [slot('2027-01-05T10:00')];
  // The customer would take a bare weekday for the nearest one.
  bad('I can come Tuesday at 10 AM.', ['2027-01-05T10:00'], '', later);
  ok('I can come Tuesday, January 5 at 10 AM.', ['2027-01-05T10:00'], '', later);
  bad('I can come next Tuesday at 10 AM.', [TEN]);
});

test('today and tomorrow are New York days at the moment of checking', () => {
  clock('2026-12-28T23:59');
  ok('I can come tomorrow at 10 AM.', [TEN]);
  bad('I can come today at 10 AM.', [TEN]);
  bad('I can come the day after tomorrow at 10 AM.', [TEN]);
  clock('2026-12-29T00:01');
  bad('I can come tomorrow at 10 AM.', [TEN]);
  ok('I can come today at 10 AM.', [TEN]);
});

test('a time without the hour is a promise too', () => {
  for (const text of [
    'I can come Tuesday morning.', 'Any time tomorrow is fine.', 'I\'m free this afternoon.', 'Tonight is fine.', 'I can come tomorrow.',
    'Does Tuesday work for you?', 'I\'m available this weekend.', 'I have Friday open.', 'Friday is free.', 'Let\'s do Friday.',
  ]) {
    bad(text, []);
    bad(text, [], '', []);
    bad(text, [], '', null);
  }
  bad('I can come Tuesday morning.', [TEN]); // the slot isn't named
  ok('Tuesday morning is free: 10 AM.', [TEN]);
  bad('Tuesday at 10 AM, or Wednesday morning.', [TEN]);
  ok('Got it, Tuesday morning. Let me confirm my schedule first.', [], 'Is Tuesday morning possible?');
  bad('Tuesday afternoon works.', [], 'Is Tuesday morning possible?');
});

test('a time of the customer counts only on the customer\'s day', () => {
  ok('Got it, Wednesday at 5:30 PM. Let me confirm my schedule first.', [], 'Wednesday at 5:30?');
  bad('Got it, Thursday at 5:30 PM.', [], 'Wednesday at 5:30?');
  ok('Got it, Wednesday at 5:30 PM.', [], 'Can you come Wednesday?\n5:30pm is best');
  bad('How about 5 PM?', [], 'I have 5 shelves');
  ok('I don\'t have 3 PM on Tuesday, but 1 PM is free.', [ONE], 'Tuesday at 3pm?');
});

test('an empty list and a missing one both allow no offers', () => {
  bad('I can come Tuesday at 10 AM.', [TEN], '', []);
  bad('Sounds good.', [TEN], '', null);
  ok('Sounds good.', [], '', null);
  ok('Got it, 5:30 PM.', [], 'Can you do 5:30pm?', null);
});

test('namesTime tells whether there is a time to check', () => {
  for (const text of ['At 10 AM?', 'Tuesday morning', 'See you tomorrow']) assert.equal(namesTime(text), true, text);
  for (const text of ['My rate is $69 per hour with a 2-hour minimum ($138).', 'Is it a 65 inch TV?']) assert.equal(namesTime(text), false, text);
});

test('the customer\'s words keep the day they were said on', () => {
  const said = (from: Message['from'], text: string, sentAt: string): Message => ({ id: text, from, text, sentAt: new Date(at(sentAt)).toISOString(), attachments: [] });
  const lead = {
    description: 'Need it today', createdAt: new Date(at('2026-12-26T12:00')).toISOString(),
    details: [{ question: 'At 9 AM?', answer: 'At 8 AM' }],
    times: [{ start: '2026-12-29T15:00:00.000Z', end: '2026-12-29T17:00:00.000Z' }, { start: '2026-12-30T15:00:00.000Z', end: '' }],
    messages: [said('business', 'How about 7 PM?', '2026-12-28T12:00'), said('customer', 'Tomorrow at 4pm or tonight', '2026-12-28T23:50')],
  } as unknown as Lead;
  assert.equal(customerWords(lead), [
    'Need it December 26', 'At 8 AM', 'December 29 at 4pm or December 28 evening',
    'Tuesday, December 29, 10:00 AM', 'Tuesday, December 29, 12:00 PM', 'Wednesday, December 30, 10:00 AM',
  ].join('\n'));
  clock('2026-12-29T00:05');
  ok('Got it, today at 4 PM.', [], customerWords(lead));
  bad('Got it, tomorrow at 4 PM.', [], customerWords(lead));
  ok('Got it, Wednesday at 10 AM.', [], customerWords(lead));
});
