import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { confirmation } from './bookingForm';
import type { Lead, Message } from './leads';
import { customerWords, fillTimes, namesOtherTime, slotList, takenFlaw, timeFlaws, type Written } from './offer';
import type { Slot } from './slots';

const TIME = 'ИИ назвал время, которого нет среди свободных, ответ не отправлен.';
const BOOKED = 'ИИ написал, что визит назначен, ответ не отправлен.';
const UNCLEAR = 'ИИ предложил время, хотя работа ещё не ясна, ответ не отправлен.';
const at = (time: string) => Date.parse(`${time}-05:00`);
const slot = (time: string): Slot => ({ start: at(time), end: at(time) + 2 * 3600_000 });
const [TEN, ONE, WED] = ['2026-12-29T10:00', '2026-12-29T13:00', '2026-12-30T13:00'];
const FREE = [TEN, ONE, WED].map(slot); // Tuesday and Wednesday

interface Options { offers?: string[]; russian?: string; customer?: string; slots?: Slot[] | null; auto?: Written['auto'] | null }
/** An automatic reply unless `auto` is null. Its offers follow from {times} unless given. */
function flaws(reply: string, { offers = reply.includes('{times}') ? [TEN] : [], russian, customer = '', slots = FREE, auto = { clear: true, finished: false } }: Options = {}) {
  return timeFlaws({ reply, russian: russian ?? (reply.includes('{times}') ? '{times}' : ''), offers, auto: auto ?? undefined }, slots, customer);
}
const ok = (reply: string, options?: Options) => assert.deepEqual(flaws(reply, options), [], reply);
const bad = (reply: string, options?: Options, flaw = TIME) => assert.equal(flaws(reply, options)[0], flaw, reply);

const clock = (time: string) => { mock.timers.reset(); mock.timers.enable({ apis: ['Date'], now: at(time) }); };
beforeEach(() => clock('2026-12-26T12:00')); // Saturday

test('slots are listed by New York time', () => {
  assert.deepEqual(slotList([FREE[0], slot('2027-01-02T13:30')]), [
    { id: TEN, label: 'Tuesday, December 29, 10:00 AM' },
    { id: '2027-01-02T13:30', label: 'Saturday, January 2, 1:30 PM' },
  ]);
  assert.deepEqual(slotList([]), []);
});

test('the code writes the offered times', () => {
  const fill = (text: string, offers: string[]) => [fillTimes(text, offers, FREE, 'en'), fillTimes(text, offers, FREE, 'ru')];
  assert.deepEqual(fill('{times}', [ONE, TEN, TEN]), ['Tuesday, December 29 at 10:00 AM or 1:00 PM', 'Вторник, 29 декабря, 10:00 или 13:00']);
  assert.deepEqual(fill('{times}?', [TEN, WED]), [
    'Tuesday, December 29 at 10:00 AM or Wednesday, December 30 at 1:00 PM?', 'Вторник, 29 декабря, 10:00 или среда, 30 декабря, 13:00?',
  ]);
  const three = [TEN, '2026-12-29T11:00', ONE];
  assert.equal(fillTimes('{times}', three, three.map(slot), 'en'), 'Tuesday, December 29 at 10:00 AM, 11:00 AM or 1:00 PM');
  assert.equal(fillTimes('No times', [], FREE, 'en'), 'No times');
});

test('the nearest days are called today and tomorrow, by New York time', () => {
  const near = ['2026-12-26T13:00', '2026-12-27T09:00', '2026-12-28T10:00'];
  const fill = (text: string, offers = near, language: 'en' | 'ru' = 'en') => fillTimes(text, offers, near.map(slot), language);
  assert.equal(fill('I can come {times}.'), 'I can come today at 1:00 PM or tomorrow at 9:00 AM or Monday, December 28 at 10:00 AM.');
  assert.equal(fill('Могу приехать {times}.', near, 'ru'), 'Могу приехать сегодня, 13:00 или завтра, 09:00 или понедельник, 28 декабря, 10:00.');
  assert.equal(fill('I can come on {times}.', [near[1]]), 'I can come tomorrow at 9:00 AM.');
  assert.equal(fill('Могу приехать в {times}.', [near[1]], 'ru'), 'Могу приехать завтра, 09:00.');
  assert.equal(fill('I can come on {times}.', [near[2]]), 'I can come on Monday, December 28 at 10:00 AM.');
  assert.equal(fill('Sure! {times} works for me.', [near[0]]), 'Sure! Today at 1:00 PM works for me.');
  assert.equal(fill('{times}?', [near[0]]), 'Today at 1:00 PM?');
  // Already Sunday in London, still Saturday here.
  clock('2026-12-26T23:30');
  assert.equal(fill('{times}', [near[1]]), 'Tomorrow at 9:00 AM');
  clock('2026-12-27T00:30');
  assert.equal(fill('{times}', [near[1]]), 'Today at 9:00 AM');
});

test('offers and {times} go together', () => {
  ok('I can come {times}. Which works better?', { offers: [TEN, ONE] });
  bad('I can come {times}.', { offers: ['2026-12-29T11:00'] });
  bad('I can come {times}.', { offers: [] });
  bad('Sounds good.', { offers: [TEN] });
  bad('I can come {times}.', { russian: 'Могу приехать.' });
  bad('I can come {times}, so {times}.');
  bad('I can come {time}.', { offers: [] });
  bad('I can come {times}.', { slots: null });
  bad('I can come {times}.', { slots: [] });
  const four = ['10:00', '11:00', '12:00', '13:00'].map((t) => `2026-12-29T${t}`);
  bad('I can come {times}.', { offers: four, slots: four.map(slot) });
  assert.equal(takenFlaw([TEN], FREE), '');
  assert.equal(takenFlaw([TEN], [FREE[1]]), TIME);
  assert.equal(takenFlaw([TEN], null), TIME);
});

test('an automatic reply offers only for a clear job', () => {
  bad('I can come {times}.', { auto: { clear: false, finished: false } }, UNCLEAR);
  ok('What size is the shelf?', { auto: { clear: false, finished: false } });
  ok('I can come {times}.', { auto: null });
});

test('questions about the job are left alone', () => {
  for (const text of [
    'Does the work need to be done by Friday?', 'What days work for you this week?', 'Which works better for you, 1 big shelf or 2?',
    'Once you pick a time, I\'ll book you.', 'Have you booked the elevator? Is it confirmed?', 'Is the delivery confirmed for this week?', 'How many doors, 2 or 3?',
    'Is it 2 or 3 shelves?', 'Do you have 4, or just 2?', 'Got it, 2 doors and 1 window.', 'Is there a deadline, like Friday?', 'Do you need it finished before December 29?',
    'If the job takes less than an hour, I charge $85 flat.', 'My rate is $69 per hour with a 2-hour minimum ($138).', 'It takes about 30 minutes after 2 hours of drying.',
    'It dries after 2 or 3 hours.', 'Is it at 5 Example St?', 'Is it on the 2nd floor?', 'Is it 1/2 or 3/4 plywood?', 'Is the wall in direct sun?', 'I see you need two shelves.',
    'Could you send a photo today?', 'I\'ll get back to you today.', 'Good morning! Do mornings or afternoons suit you?', 'I\'ll confirm it shortly.', 'It\'s not confirmed yet.',
    'May I look at 2 photos?', 'Do you need this done today, or is your schedule flexible?', 'When do you need this done, this week or next week?',
    'Is this something you need today?', 'Will the dresser arrive tomorrow or is it already there?',
    'Just checking in. Do you still need the TV mounted on Monday?', 'I\'ll get that confirmed for you shortly.', 'I have some availability. What size is the TV?',
    'Thanks for reaching out today!', 'Just checking in on your request from Friday.',
  ]) for (const slots of [FREE, null]) {
    ok(text, { slots });
    ok(text, { slots, auto: null });
  }
});

test('a deadline in an automatic reply must be the customer\'s own', () => {
  for (const text of ['You need this by Friday, no problem.', 'I see you\'re hoping to have this done by Friday. What size is the TV?']) {
    for (const slots of [FREE, null]) {
      ok(text, { customer: 'I need it by Friday', slots });
      bad(text, { customer: 'I need it by Thursday', slots });
      bad(text, { slots });
      ok(text, { slots, auto: null });
    }
  }
});

test('a booked visit may be named and called confirmed in a draft', () => {
  const draft = (reply: string, visit = slot(TEN), slots: Slot[] | null = FREE, told = true) =>
    timeFlaws({ reply, russian: reply.includes('{times}') ? '{times}' : '', offers: reply.includes('{times}') ? [ONE] : [] }, slots, '', { ...visit, told });
  for (const text of ['You\'re confirmed for Tuesday, December 29 at 10 AM.', 'See you Tuesday!', 'See you then!', 'Your visit is confirmed, 10 AM to 12 PM.', 'I\'ll be there Tuesday at 10.']) {
    for (const slots of [FREE, null]) assert.deepEqual(draft(text, undefined, slots), [], text);
  }
  assert.deepEqual(draft('You\'re confirmed for Tuesday, January 5 at 10 AM.', slot('2027-01-05T10:00')), []); // not the nearest Tuesday
  assert.deepEqual(draft('You\'re confirmed for Wednesday at 10 AM.'), [TIME, BOOKED]);
  assert.deepEqual(draft('You\'re confirmed for Tuesday at 1 PM.'), [TIME, BOOKED]);
  assert.deepEqual(draft('You\'re booked for {times}.'), [BOOKED]);
  assert.deepEqual(draft('I can come Wednesday.'), [TIME]);
  // The customer hasn't been told: its time is fine, calling it settled isn't.
  const untold = (reply: string) => draft(reply, undefined, undefined, false);
  assert.deepEqual(untold('I have you down for Tuesday, December 29, 10 AM to 12 PM. Does that work?'), []);
  assert.deepEqual(untold('You\'re confirmed for Tuesday, December 29 at 10 AM.'), [BOOKED]);
  assert.deepEqual(untold('See you then!'), [BOOKED]);
});

test('a message to the customer may name only the time of its visit', () => {
  const other = (text: string, start = TEN, end = '2026-12-29T12:00', name = 'Alex') => namesOtherTime(text, start, end, name);
  for (const text of [
    'You\'re confirmed for Tuesday, December 29 at 10 AM. See you then!', 'See you Tues at 10!', 'See you on 12/29, 10:00.', 'See you the 29th at 10 o’clock.', 'All set, thank you!', '',
    'Tuesday, 10 AM to 12 PM.', 'It\'s at 5 Example St, on the 2nd floor. I charge $85.', 'Have a great weekend!', 'Thanks for reaching out today! See you Tuesday.', 'It takes about 30 minutes.',
  ]) assert.equal(other(text), '', text);
  for (const words of ['Wednesday', '2 PM', '10 PM', 'December 30', 'January 29', 'tomorrow', 'noon', '14:00']) assert.equal(other(`See you Tuesday, ${words}!`), words);
  assert.equal(other('See you on 12/30.'), '12/30');
  assert.equal(other('See you tomorrow at 9:30 AM!', '2026-12-27T09:30', '2026-12-27T11:30'), '');
  // Further away than offers go.
  assert.equal(other('You\'re confirmed for Tuesday, March 30 at 10 AM.', '2027-03-30T10:00', '2027-03-30T12:00'), '');
  assert.equal(other('You\'re confirmed for Tuesday, March 23 at 10 AM.', '2027-03-30T10:00', '2027-03-30T12:00'), 'March 23');
});

test('a customer called Sun or Wed is not a day', () => {
  const other = (text: string, name: string) => namesOtherTime(text, TEN, '2026-12-29T12:00', name);
  assert.equal(other(confirmation('Sun-Hee', TEN).en, 'Sun-Hee'), '');
  for (const name of ['Sun', 'Mon', 'Wed', 'Thu', 'Sat']) {
    assert.equal(other(confirmation(name, TEN).en, name), '');
    assert.equal(other(`Hello, ${name}!\nSee you Tuesday.`, name), '');
    assert.equal(other(`Hi ${name}, see you ${name} at 10 AM.`, name), name);
    assert.equal(other(`Hi ${name}, see you then.`, 'Alex'), name);
    assert.equal(other(`${name} at 10 AM it is.`, name), name);
  }
});

test('a visit is never settled', () => {
  const customer = 'Tuesday at 10 AM works. December 29 is fine.';
  for (const text of [
    'Tuesday at 10 AM it is!', 'Tuesday at 10 AM is yours.', 'I\'ll come Tuesday at 10 AM then.', 'I\'m confirming you for Tuesday at 10 AM.',
    'Great, I\'ve got you for Tuesday at 10 AM.', 'I\'ll hold Tuesday at 10 AM for you.', 'Your appointment for Tuesday, December 29 at 10 AM is set.',
  ]) bad(text, { customer });
  assert.deepEqual(flaws('Your slot is reserved: Tuesday at 10 AM.', { customer }), [TIME, BOOKED]);
  for (const text of [
    'You\'re booked!', 'Great, you’re all set for the visit.', 'It\'s booked.', 'Your visit is confirmed.', 'You\'re locked in.', 'I\'ve scheduled you.', 'You\'re on the schedule.',
    'See you then!', 'See you soon.', 'Your spot is reserved.', 'You\'re booked, I\'ll see you then!', 'It\'s booked, and I\'ll bring all the tools.',
    'Your visit is confirmed, let me know if anything changes.', 'The visit is scheduled.', 'Your visit has been scheduled.', 'Your appointment is set.',
    'Confirmed!', 'Great, booked!', 'I\'ll be there.',
  ]) {
    bad(text, {}, BOOKED);
    bad(text, { slots: null, auto: null }, BOOKED);
  }
  for (const text of ['See you {times}.', 'I\'ll see you {times}.', '{times} is yours.', '{times} it is!', 'Great, {times} it is.']) bad(text, {}, BOOKED);
  ok('I\'ll message you once it\'s confirmed.');
});

test('days and times that nobody offered are refused', () => {
  for (const text of [
    'Monday would be good.', 'Would Monday suit you?', 'Shall we say Monday?', 'I have an opening Monday.', '{times} or Monday if you prefer.', '{times} or later',
    '{times} or any time after', 'I can come in the morning.', 'I\'m free all week.', 'I\'m available any time.', 'I can come right now.', 'I can come by in two hours.',
    'Tomorrow is fine.', 'Tonight?', 'Next week works.', 'How about the weekend?', 'I can come December 31.', 'I can come 12/31.', 'I can come the 31st.', 'Is Thurs OK?',
    'Would 3 PM work?', 'Would 3:30 work?', 'How about noon?', '3 o’clock?', 'I can come at 3.', 'I can come after 3 if you like.', 'I can come today.',
    'I have some availability this week.', 'I should be able to come this afternoon.', 'I can come this evening.', 'I\'m free this morning.',
    'Want to get this done Monday at 3 PM?', 'Thanks for reaching out today! Friday works.', 'I can do your request Friday.', 'Would Monday work, or do you need it sooner?', 'Do you need this done today, or would Monday work?', 'Do you need me to do it Monday?', 'You\'ll have it done by Friday.',
    'I can have it done by Friday if you need.', 'Can I stop by Friday?', 'Do you need me to come by Friday?',
  ]) {
    bad(text);
    bad(text, { auto: null });
    if (!text.includes('{times}')) bad(text, { slots: null });
  }
});

test('the customer\'s own time needs confirming', () => {
  bad('I\'m free Monday at 3 PM.', { customer: 'Monday at 3 PM?' });
  bad('I can come at 5 PM.', { customer: 'I get home at 5 PM' });
  bad('I can come Tuesday at 3 PM.', { customer: 'Tuesday is good. My kid gets home at 3pm' });
  for (const end of ['Let me confirm my schedule first.', 'I\'ll confirm it shortly.', 'I’ll confirm shortly.', 'Let me check my schedule.', 'I\'ll confirm the exact time soon.',
    'I\'ll be in touch shortly to confirm.', 'I\'ll get that confirmed.', 'I\'ll need to confirm.', 'I\'ll need to confirm my schedule.']) {
    ok(`Got it, Monday at 3 PM. ${end}`, { customer: 'monday at 3pm?' });
    bad(`Got it, Monday at 4 PM. ${end}`, { customer: 'monday at 3pm?' });
    bad(`Got it, Friday at 3 PM. ${end}`, { customer: 'monday at 3pm?' });
  }
  for (const text of ['Monday at 3 PM is free.', 'Monday is open.', 'I can come Monday at 3 PM.', 'I\'m available Monday.', 'I\'m free at 3 PM.', 'Monday at 3 PM works for me.']) {
    bad(`${text} I'll confirm it shortly.`, { customer: 'Monday at 3 PM?' });
    ok(text, { customer: 'Monday at 3 PM?', auto: null });
  }
  bad('Got it, Monday at 3 PM. Let me confirm the wall type.', { customer: 'Monday at 3 PM?' });
  // The owner reads a draft.
  ok('I\'m free Monday at 3 PM.', { customer: 'Monday at 3 PM?', auto: null });
  ok('Got it, 3 PM. I\'ll confirm it shortly.', { customer: 'at 3?' });
  bad('Got it, 3 AM. I\'ll confirm it shortly.', { customer: '3pm' });
});

test('handing over an offered time needs confirming too', () => {
  const auto = { clear: true, finished: true };
  bad('Got it, {times}.', { auto });
  ok('Got it, {times}. I\'ll confirm it shortly.', { auto });
});

test('without a calendar a draft may name the time from the owner\'s wish', () => {
  ok('I can come tomorrow at 3 PM.', { slots: null, auto: null });
});

test('the customer\'s days are the days they meant', () => {
  const said = (from: Message['from'], text: string, sentAt: string): Message => ({ id: text, from, text, sentAt: new Date(at(sentAt)).toISOString(), attachments: [] });
  const lead = {
    description: 'Need it today', createdAt: new Date(at('2026-12-26T12:00')).toISOString(),
    details: [{ question: 'At 9 AM?', answer: 'At 8 AM' }],
    times: [{ start: '2026-12-31T15:00:00.000Z', end: '2026-12-31T17:00:00.000Z' }],
    messages: [said('business', 'How about 7 PM?', '2026-12-28T12:00'), said('customer', 'Tomorrow at 4pm', '2026-12-28T23:50')],
  } as unknown as Lead;
  const customer = customerWords(lead);
  assert.equal(customer, ['Need it December 26', 'At 8 AM', 'December 29 at 4pm', 'Thursday, December 31, 10:00 AM'].join('\n'));
  clock('2026-12-29T00:05');
  ok('Got it, today at 4 PM. I\'ll confirm shortly.', { customer });
  ok('Got it, Tuesday at 4 PM. I\'ll confirm shortly.', { customer });
  bad('Got it, tomorrow at 4 PM. I\'ll confirm shortly.', { customer });
  ok('Got it, Thursday at 10 AM. I\'ll confirm shortly.', { customer });
  bad('Got it, Thursday at noon. I\'ll confirm shortly.', { customer }); // the end of the window
});
