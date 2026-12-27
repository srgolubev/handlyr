import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import {
  addressNote, bookingErrors, foreignPhones, confirmation, endFrom, endOn, fillFrom, fixedFields, followVisit, hasToPick, matchRequests, parseBooking, readForm, readSaid, refill, replacesRelay, saidWith, splitContact, typedFields,
  type BookingForm, type Card, type Choice, type Contact, type JobberRequest, type Said,
} from './bookingForm';
import { LABOR, lineFrom, money, totalOf } from './services';
import { isBookable, type Booking, type Lead } from './leads';

/** A Saturday noon in New York. */
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T12:00:00-05:00') });
});

const lead = { id: '1', name: 'Alex Sample', phone: '(212) 555-0101', status: 'open', createdAt: '2026-12-26T17:00:00.000Z' } as Lead;
const form: BookingForm = {
  name: 'Alex Sample', phone: '(212) 555-0101', street: '5 Example St', apt: '', city: 'Testville', state: 'NY', zip: '11201',
  start: '2026-12-29T10:00', end: '2026-12-29T12:00', title: 'Shelves', lines: [], notes: '', requestId: '', clientId: '', message: '',
};
const request = (id: string, extra: Partial<JobberRequest> = {}): JobberRequest =>
  ({ id, clientId: `client-${id}`, name: 'Robin Other', phones: [], title: 'Request', createdAt: '2026-12-26T17:05:00Z', own: [], places: [], more: false, ...extra });

const other = request('other');
const samePhone = request('phone', { phones: ['+12125550101'], createdAt: '2026-12-22T17:00:00Z' });
const sameNameWithinHour = request('name', { name: ' alex  SAMPLE', createdAt: '2026-12-26T16:01:00Z' });
const sameNameA = request('a', { name: 'Alex Sample' });
const sameNameB = request('b', { name: 'Alex Sample' });
const sameNameMonthEarlier = request('old', { name: 'Alex Sample', createdAt: '2026-11-26T17:00:00Z' });

test('one clear request is chosen, otherwise the owner decides', () => {
  assert.equal(matchRequests(lead, [samePhone, other]).chosen, samePhone.id);
  assert.equal(matchRequests(lead, [sameNameWithinHour]).chosen, sameNameWithinHour.id);
  assert.equal(matchRequests(lead, [sameNameA, sameNameB]).chosen, '');
  assert.equal(matchRequests(lead, [sameNameMonthEarlier]).chosen, '');
  assert.equal(matchRequests(lead, [samePhone, { ...samePhone, id: 'phone2' }]).chosen, '');
  assert.equal(matchRequests(lead, [{ ...sameNameA, phones: samePhone.phones }]).chosen, 'a'); // matches both ways, still one
  const mixed = matchRequests(lead, [other, samePhone, sameNameA]); // an old request by phone, a new one by name
  assert.equal(mixed.chosen, '');
  assert.deepEqual(mixed.list.map((r) => r.id), ['a', 'phone', 'other']);
  assert.equal(matchRequests(lead, [request('late', { name: 'Alex Sample', createdAt: '2026-12-26T18:01:00Z' })]).chosen, '');
});

test('a missing phone or name matches nobody', () => {
  const blank = request('blank', { name: '', phones: [''] });
  assert.equal(matchRequests({ ...lead, phone: '', name: '' }, [blank]).chosen, '');
  assert.equal(matchRequests({ ...lead, phone: '', name: 'Без имени' }, [request('x', { name: 'Без имени' })]).chosen, '');
});

test('every request is listed, the likely ones first, then the newest', () => {
  const older = request('older', { createdAt: '2026-12-20T17:00:00Z' });
  assert.deepEqual(matchRequests(lead, [older, other, samePhone]).list.map((r) => r.id), ['phone', 'other', 'older']);
});

test('a form is read, or the answer says what is wrong', () => {
  assert.match(parseBooking({ ...form, zip: '' }) as string, /индекс/);
  assert.match(parseBooking({ ...form, end: form.start }) as string, /время/);
  assert.equal(typeof parseBooking({ ...form, phone: '' }), 'object'); // the phone is optional
  assert.deepEqual(parseBooking({ ...form, state: ' ny ', name: ' Alex Sample ' }), { ...form, phone: '2125550101' });
  for (const v of [null, 'text', [], { ...form, name: 5 }, { ...form, name: 'x'.repeat(5000) }]) assert.equal(typeof parseBooking(v), 'string');
  assert.equal(typeof parseBooking({ ...form, title: undefined }), 'string');
});

test('the services are read with the form', () => {
  const line = lineFrom(LABOR, '3');
  assert.deepEqual((parseBooking({ ...form, lines: [line] }) as BookingForm).lines, [line]);
  assert.match(parseBooking({ ...form, lines: [{ ...line, quantity: '' }] }) as string, /количество/);
  for (const lines of [null, 'x', [null], [{ ...line, name: ' ' }], [{ ...line, category: 'OTHER' }], [{ ...line, price: 69 }], Array(21).fill(line)]) assert.equal(readForm({ ...form, lines }), null);
  const { lines, ...before } = form; // pages and bookings from before the services
  assert.deepEqual(readForm(before)?.lines, lines);
  assert.deepEqual(readForm({ ...before, hours: '3' })?.lines, [line]);
});

test('numbers of a line, as people type them', () => {
  const line = (price: string, quantity: string) => ({ ...lineFrom(LABOR, quantity), price });
  assert.equal(totalOf([line('69', '3'), line('-69', '1')]), 138); // a deduction in the catalog
  assert.equal(totalOf([line('83,77', '1.5')]), 125.66);
  assert.equal(totalOf([]), 0);
  for (const [price, quantity] of [['', '1'], ['x', '1'], ['1e3', '1'], ['100000', '1'], ['69', ''], ['69', '0'], ['69', '-1'], ['69', '1000'], ['.', '1']]) assert.equal(totalOf([line(price, quantity)]), null, `${price} ${quantity}`);
  assert.deepEqual([money(207), money(103.5), money(-69)], ['$207', '$103.50', '-$69']);
});

test('a request not chosen is not the same as a new client', () => {
  assert.equal(parseBooking({ ...form, requestId: null }), 'Выберите заявку или нового клиента.');
  assert.deepEqual(Object.keys(bookingErrors({ ...form, requestId: null })), ['requestId']);
  assert.equal((parseBooking({ ...form, requestId: '' }) as BookingForm).requestId, '');
  assert.equal(readForm({ ...form, requestId: null })?.requestId, null);
  assert.equal(readForm({ ...form, title: null }), null);
});

test('a day that has passed is refused, earlier today is not', () => {
  const on = (date: string) => bookingErrors({ ...form, start: `${date}T09:00`, end: `${date}T10:00` });
  assert.deepEqual(on('2026-12-25'), { start: 'Эта дата уже прошла.' });
  assert.deepEqual(on('2026-12-26'), {});
});

test('a passed day is allowed for a visit that may exist', () => {
  const old = { ...form, start: '2026-12-25T09:00', end: '2026-12-25T10:00' };
  const saved = (extra: Partial<Booking>): Booking => ({ at: lead.createdAt, form: old, ...extra });
  assert.deepEqual(bookingErrors(old, saved({ pending: 'visit' })), {});
  assert.deepEqual(bookingErrors(old, saved({ visitId: 'visit' })), {});
  assert.deepEqual(Object.keys(bookingErrors(old, saved({ jobId: 'job' }))), ['start']);
  assert.deepEqual(Object.keys(bookingErrors({ ...old, start: '2026-12-25T08:00' }, saved({ pending: 'visit' }))), ['start']);
});

test('each problem belongs to its field', () => {
  assert.deepEqual(bookingErrors(form), {});
  const empty = { ...Object.fromEntries(Object.keys(form).map((k) => [k, ''])), lines: [] } as unknown as BookingForm;
  assert.deepEqual(Object.keys(bookingErrors(empty)).sort(), ['city', 'end', 'name', 'start', 'state', 'street', 'zip']);
  assert.deepEqual(Object.keys(bookingErrors({ ...form, phone: '555-0101' })), ['phone']);
  assert.deepEqual(Object.keys(bookingErrors({ ...form, start: '2026-02-30T10:00' })), ['start']);
  // The clocks skip this hour in New York.
  assert.deepEqual(Object.keys(bookingErrors({ ...form, start: '2027-03-14T02:30', end: '2027-03-14T04:00' })), ['start']);
  assert.deepEqual(Object.keys(bookingErrors({ ...form, end: '2026-12-31T10:00' })), ['end']); // longer than a day
  assert.deepEqual(bookingErrors({ ...form, start: '2026-12-29T23:00', end: '2026-12-30T01:00' }), {});
});

test('an unfinished form can be read for a check', () => {
  assert.equal(readForm({ ...form, name: '' })?.name, '');
  assert.equal(readForm({ start: form.start }), null);
});

test('the end follows the start', () => {
  assert.equal(endFrom('2026-12-29T10:00', 120), '2026-12-29T12:00');
  assert.equal(endFrom('2026-12-29T23:00', 120), '2026-12-30T01:00');
  assert.equal(endFrom('', 120), '');
  assert.equal(endOn('2026-12-31T23:00', '01:00'), '2027-01-01T01:00'); // past midnight
  assert.equal(endOn('2026-12-29T10:00', '10:00'), '2026-12-29T10:00');
  assert.equal(endOn('2026-12-29T21:00', '09:00'), '2026-12-30T09:00'); // twelve hours at most
  assert.equal(endOn('2026-12-29T10:00', '01:00'), '2026-12-29T01:00'); // meant 1 PM
  assert.equal(endOn('2026-12-29T10:00', ''), '');
  assert.equal(endOn('', '10:00'), '');
  assert.equal(endOn('122026-12-29T10:00', '11:00'), ''); // a year with too many digits
});

test('a start moved past an edited end is an error, not a night visit', () => {
  const start = '2026-12-29T13:00';
  assert.match(bookingErrors({ ...form, start, end: endOn(start, '12:00') }).end ?? '', /позже начала/);
});

test('the confirmation is the date, time, address and phone', () => {
  const at = (start: string, extra: Partial<BookingForm> = {}) => confirmation({ ...form, apt: '2B', state: 'ny', phone: '2125550101', start, ...extra });
  assert.equal(at('2026-12-29T16:00').en,
    'Your appointment is confirmed.\n\nDate: Tuesday, December 29\nTime: 4 PM\nAddress: 5 Example St, 2B, Testville, NY 11201\nPhone: (212) 555-0101');
  assert.equal(at('2026-12-29T16:00').ru,
    'Запись подтверждена.\n\nДата: вторник, 29 декабря\nВремя: 16:00\nАдрес: 5 Example St, 2B, Testville, NY 11201\nТелефон: (212) 555-0101');
  assert.equal(at('2026-12-29T09:30', { phone: '', street: '' }).en, 'Your appointment is confirmed.\n\nDate: Tuesday, December 29\nTime: 9:30 AM');
  assert.deepEqual(at(''), { en: '', ru: '' });
});

test('an edited message follows the time, address and phone, or needs another look', () => {
  const text = (about: BookingForm) => `${confirmation(about).en}\nParking is $5 $& free.`;
  for (const change of [{ start: '2026-12-30T14:00' }, { street: '7 $& St' }, { phone: '2125550142' }, { start: '2026-12-30T14:00', apt: '3', phone: '2125550142' }]) {
    const is = { ...form, ...change };
    assert.deepEqual(followVisit(text(form), form, is), { text: text(is) });
  }
  const own = 'See you at 10!';
  assert.deepEqual(followVisit(own, form, form), { text: own });
  assert.deepEqual(followVisit(own, form, { ...form, street: '7 Other St', phone: '2125550142' }), { text: own });
  assert.equal(followVisit(own, form, { ...form, start: '2026-12-29T14:00' }).changed, 'time');
  assert.equal(followVisit('Written before the time', { ...form, start: '' }, form).changed, 'time');
  assert.equal(followVisit(text(form), form, { ...form, start: '' }).changed, 'time');
  assert.equal(followVisit('Address: 5 Example St, side door', form, { ...form, street: '7 Other St' }).changed, 'address');
  assert.equal(followVisit(text(form), form, { ...form, phone: '' }).changed, 'phone');
  assert.equal(followVisit(text({ ...form, phone: '' }), { ...form, phone: '' }, form).changed, 'phone');
});

test('the address and phone can be taken out of our message', () => {
  assert.deepEqual(splitContact(`${confirmation(form).en}\nSee you!`), {
    rest: 'Your appointment is confirmed.\n\nDate: Tuesday, December 29\nTime: 10 AM\nSee you!',
    contact: 'Адрес: 5 Example St, Testville, NY 11201\nТелефон: (212) 555-0101',
  });
  assert.deepEqual(splitContact('See you!'), { rest: 'See you!', contact: '' });
});

test('only an open or booked lead with something left to do can be booked', () => {
  const withBooking = (booking: Partial<Booking>): Lead => ({ ...lead, booking: { at: lead.createdAt, ...booking } });
  assert.equal(isBookable(lead), true);
  assert.equal(isBookable({ ...lead, status: 'booked' }), true);
  assert.equal(isBookable(withBooking({ jobId: 'job', pending: 'visit' })), true);
  // The visit exists, but the status and message are left to do.
  assert.equal(isBookable(withBooking({ visitId: 'visit' })), true);
  for (const message of ['sending', 'sent', 'unknown'] as const) assert.equal(isBookable(withBooking({ visitId: 'visit', message })), false);
  assert.equal(isBookable({ ...withBooking({ visitId: 'visit' }), status: 'booked' }), false);
  for (const status of ['done', 'lost', 'archived'] as const) assert.equal(isBookable({ ...lead, status }), false);
});

test('a form from before clients could be chosen is read as one without a client', () => {
  const { clientId, ...before } = form;
  assert.equal(clientId, '');
  assert.deepEqual(parseBooking(before), { ...form, phone: '2125550101' });
  assert.equal(readForm({ ...form, clientId: 5 }), null);
  assert.equal(readForm({ ...form, clientId: 'client' })?.clientId, 'client');
  // A request brings its own client.
  assert.equal(readForm({ ...form, requestId: 'request', clientId: 'client' })?.clientId, '');
  assert.equal(readForm({ ...form, requestId: null, clientId: 'client' })?.clientId, '');
});

test('the name and phone are fixed only for a client created here', () => {
  const saved = (extra: Partial<BookingForm>, booking: Partial<Booking> = {}): Booking => ({ at: lead.createdAt, form: { ...form, ...extra }, clientId: 'c', ...booking });
  const isNew = { requestId: '', clientId: '' };
  assert.deepEqual(fixedFields(saved({}), isNew), ['name', 'phone']);
  assert.deepEqual(fixedFields(saved({ clientId: undefined }), isNew), ['name', 'phone']); // saved before this field
  assert.deepEqual(fixedFields(saved({}), { requestId: '', clientId: 'c' }), []);
  assert.deepEqual(fixedFields(saved({ clientId: 'c' }), { requestId: '', clientId: 'c' }), []);
  assert.deepEqual(fixedFields(saved({ clientId: 'c' }), isNew), []);
  assert.ok(fixedFields(saved({ clientId: 'c' }, { jobId: 'job' }), isNew).includes('clientId'));
});

const NOWHERE = { street: '', apt: '', city: '', state: '', zip: '' };
const RELAY = '(212) 555-0101';
const home = { street: '5 Example St', apt: '2', city: 'Testville', state: 'NY', zip: '11201' };
const work = { street: '7 Other St', apt: '', city: 'Otherville', state: 'NJ', zip: '07001' };
const card = (places: Card['places'], phones: string[] = [], more = false): Card =>
  ({ name: 'Alex Sample', phones, own: phones.map((p) => p.replace(/^\+1|\D/g, '')).filter((p) => p !== '2125550101'), places, more });
const contact = (extra: Partial<Contact> = {}): Contact => ({ ...NOWHERE, phone: '', ...extra });
const said = (extra: Partial<Said> = {}): Said => ({ ...contact(), chatRead: true, ...extra });
const [NEW, A, B]: Choice[] = ['', 'a', 'b'].map((clientId) => ({ requestId: '', clientId }));
/** What the form was opened with, for client A. */
const opened = (known: Said | null, shown: Contact, choice = A) => ({ said: known, form: { ...form, ...shown, ...choice } });

test('the phone is what the customer wrote, else the only other one in the card, never the one from Thumbtack', () => {
  const phone = (written: string, phones: string[]) => fillFrom(said({ phone: written }), card([], phones)).phone;
  assert.equal(phone('(212) 555-0142', ['+12125550101', '+12125550177']), '(212) 555-0142');
  assert.equal(phone('', ['+12125550101', '+12125550177']), '(212) 555-0177');
  assert.equal(phone('', ['+12125550177', '(212) 555-0177']), '(212) 555-0177');
  assert.equal(phone('', ['+12125550101']), '');
  assert.equal(phone('', ['+12125550177', '+12125550178']), '');
  assert.equal(fillFrom(said(), undefined).phone, '');
});

test('another client brings another address and phone, but what the owner typed stays', () => {
  const first = card([home], ['+12125550177']);
  const second = card([work], ['+12125550178']);
  const shown = fillFrom(said(), first);
  assert.deepEqual(shown, { ...home, phone: '(212) 555-0177' });
  const draft = opened(said(), shown);
  assert.deepEqual(refill(draft, shown, new Set(), B, second), { ...work, phone: '(212) 555-0178' });
  assert.deepEqual(refill(draft, shown, new Set(), NEW, undefined), contact()); // a new client has neither

  // Nothing of the second client's address is mixed into the one the owner typed, and nothing of the first's on the way back.
  const typed = { ...shown, street: '9 Sample Ave', phone: '(212) 555-0143' };
  const alone = contact({ street: '9 Sample Ave', phone: '(212) 555-0143' });
  assert.deepEqual(refill(draft, typed, new Set(['street', 'phone']), B, second), alone);
  assert.deepEqual(refill(draft, alone, new Set(['street', 'phone']), A, first), alone);
  assert.deepEqual(refill(draft, { ...shown, apt: '' }, new Set(['apt']), A, first), { ...home, apt: '', phone: '(212) 555-0177' }); // emptied on purpose
  // What the customer said is stronger than any card.
  const chat = contact({ ...home, phone: '(212) 555-0142' });
  assert.deepEqual(refill(opened(said(chat), chat), chat, new Set(), B, second), chat);
});

test('a street the owner emptied is filled again, and is not theirs any more', () => {
  const [first, second] = [card([home]), card([work])];
  const draft = opened(said(), contact(home));
  const emptied = contact({ ...home, street: '' });
  assert.deepEqual([...typedFields(new Set(['street', 'apt']), emptied)], ['apt']);
  const refilled = refill(draft, emptied, typedFields(new Set(['street']), emptied), A, first);
  assert.equal(refilled.street, home.street);
  assert.deepEqual(refill(draft, refilled, typedFields(new Set(), refilled), B, second), contact(work));
});

test('when it is not known what the chat said, another client gets nothing of the first, and nothing by itself', () => {
  const [first, second] = [card([home], ['+12125550177']), card([work], ['+12125550178'])];
  const shown = contact({ ...home, phone: '(212) 555-0177' });
  const draft = opened(null, shown);
  for (const [choice, its] of [[B, second], [NEW, undefined]] as const) {
    assert.deepEqual(refill(draft, shown, new Set(), choice, its), contact());
    assert.deepEqual(refill(draft, { ...shown, phone: '(212) 555-0143' }, new Set(['phone']), choice, its), contact({ phone: '(212) 555-0143' }));
  }
  assert.deepEqual(refill(draft, contact(), new Set(), A, first), shown); // back to what was saved
  assert.equal(hasToPick(null, second), true); // so the address is one press away
  assert.equal(hasToPick(null, card([])), false);
});

test('what the chat said is kept with the booking, and what the owner typed counts as said', () => {
  const heard = said({ ...home, phone: '(212) 555-0142' });
  assert.deepEqual(saidWith(heard, contact({ ...home, street: '9 Sample Ave', apt: '', phone: '' }), new Set(['street', 'apt', 'phone'])),
    { ...heard, street: '9 Sample Ave', apt: '' }); // a phone taken out is still what the customer wrote
  assert.deepEqual(saidWith(heard, contact(work), new Set()), heard); // from a card
  assert.equal(saidWith(null, contact(home), new Set(['street'])), undefined);
  assert.deepEqual(readSaid({ ...heard, extra: 1 }), heard);
  for (const v of [null, 'x', {}, { ...heard, city: 5 }, { ...heard, zip: '1'.repeat(11) }]) assert.equal(readSaid(v), undefined);
  assert.equal(readSaid({ ...heard, chatRead: 'yes' })?.chatRead, false);
});

test('the owner picks an address when the client has several, or the only one contradicts', () => {
  assert.equal(hasToPick(said(), card([home, work])), true);
  assert.equal(hasToPick(said({ zip: '11375' }), card([home])), true);
  assert.equal(hasToPick(said(), card([home])), false);
  assert.equal(hasToPick(said(home), card([home, work])), false);
  assert.equal(hasToPick(said(), undefined), false);
});

test('a line says where the address stands', () => {
  const FROM_CARD = 'Адрес из карточки Jobber. Проверьте, что он не изменился.';
  const KNOWN = 'Такой адрес уже есть в карточке Jobber.';
  assert.equal(addressNote(home, card([home]), true), FROM_CARD);
  assert.equal(addressNote({ ...home, street: '5 Example Street' }, card([work, home]), false), KNOWN);
  assert.equal(addressNote(home, card([work]), false), 'В карточке Jobber другой адрес: 7 Other St, Otherville, NJ, 07001. Этот добавлю как новый, старый останется.');
  assert.equal(addressNote({ ...home, apt: '3' }, card([home]), true), 'В карточке Jobber другой адрес: 5 Example St, 2, Testville, NY, 11201. Этот добавлю как новый, старый останется.');
  assert.match(addressNote({ ...home, apt: '3' }, card([home, work]), false), /^В карточке Jobber другие адреса: .*; 7 Other St.*старые останутся\.$/);
  assert.equal(addressNote(home, card([]), false), '');
  assert.equal(addressNote(home, undefined, false), '');
  assert.equal(addressNote(NOWHERE, card([home, work]), false), '');
  assert.equal(addressNote(home, card([work], [], true), false), ''); // the card has more than was read
});

test('the form knows when the number from Thumbtack will be replaced', () => {
  const both = card([], ['+12125550101', '+12125550142']);
  assert.equal(replacesRelay(card([], ['+12125550101']), '(212) 555-0142', RELAY), true);
  assert.equal(replacesRelay(both, '212 555 0142', RELAY), true);
  assert.equal(replacesRelay(card([], ['+12125550142']), '(212) 555-0142', RELAY), false);
  assert.equal(replacesRelay(both, '', RELAY), false);
  assert.equal(replacesRelay(both, '555', RELAY), false);
  assert.equal(replacesRelay(both, RELAY, RELAY), false);
  assert.equal(replacesRelay(both, '(212) 555-0142', ''), false);
  assert.equal(replacesRelay(undefined, '(212) 555-0142', RELAY), false);
});

test("another lead's number is nobody's own", () => {
  const leads = [lead, { ...lead, id: '2', phone: '+1 212 555 0177' }, { ...lead, id: '3' }, { ...lead, id: '4', phone: '' }];
  assert.deepEqual([...foreignPhones(lead, leads)], ['2125550177']); // the same number on two leads is still this one's
  const shared = { ...card([], ['+12125550101', '+12125550177']), own: [] };
  assert.equal(fillFrom(said(), shared).phone, '');
  assert.equal(replacesRelay(shared, '(212) 555-0177', RELAY), false);
  assert.equal(replacesRelay(shared, '(212) 555-0142', RELAY), true);
});

test('the likely requests are counted', () => {
  assert.equal(matchRequests(lead, [other]).likely, 0);
  assert.equal(matchRequests(lead, [samePhone, other]).likely, 1);
  assert.equal(matchRequests(lead, [sameNameA, sameNameB]).likely, 2);
});
