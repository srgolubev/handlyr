import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import {
  bookingErrors, confirmation, endFrom, endOn, followVisit, matchRequests, parseBooking, readForm, type BookingForm, type JobberRequest,
} from './bookingForm';
import { isBookable, type Booking, type Lead } from './leads';

/** A Saturday noon in New York. */
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T12:00:00-05:00') });
});

const lead = { id: '1', name: 'Alex Sample', phone: '(212) 555-0101', status: 'open', createdAt: '2026-12-26T17:00:00.000Z' } as Lead;
const form: BookingForm = {
  name: 'Alex Sample', phone: '(212) 555-0101', street: '5 Example St', apt: '', city: 'Testville', state: 'NY', zip: '11201',
  start: '2026-12-29T10:00', end: '2026-12-29T12:00', title: 'Shelves', notes: '', requestId: '', message: '',
};
const request = (id: string, extra: Partial<JobberRequest> = {}): JobberRequest =>
  ({ id, clientId: `client-${id}`, name: 'Robin Other', phones: [], title: 'Request', createdAt: '2026-12-26T17:05:00Z', ...extra });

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
  const empty = Object.fromEntries(Object.keys(form).map((k) => [k, ''])) as unknown as BookingForm;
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

test('the confirmation names the day and hour in both languages', () => {
  assert.equal(confirmation('Alex', '2026-12-29T16:00').en, "Hi Alex, you're confirmed for Tuesday, December 29 at 4 PM. See you then!");
  assert.match(confirmation('Alex', '2026-12-29T16:00').ru, /Alex.*вторник, 29 декабря.*16:00/);
  assert.match(confirmation('', '2026-12-29T09:30').en, /^Hi, you're confirmed for Tuesday, December 29 at 9:30 AM\./);
  assert.deepEqual(confirmation('Alex', ''), { en: '', ru: '' });
});

test('an edited message follows the name and start, or needs another look', () => {
  const was = { name: 'Alex', start: '2026-12-29T10:00' };
  const later = { ...was, start: '2026-12-29T14:00' };
  const text = (name: string, start: string) => `${confirmation(name, start).en} Parking is $5 $& free.`;
  assert.equal(followVisit(text(was.name, was.start), was, later), text('Alex', later.start));
  assert.equal(followVisit(text(was.name, was.start), was, { ...later, name: 'Robin $&' }), text('Robin $&', later.start));
  assert.equal(followVisit('See you at 10!', was, was), 'See you at 10!');
  assert.equal(followVisit('See you at 10!', was, later), null);
  assert.equal(followVisit('See you at 10!', was, { ...was, name: 'Robin' }), null);
  assert.equal(followVisit('Written before the time', { name: 'Alex', start: '' }, was), null);
  assert.equal(followVisit(text(was.name, was.start), was, { ...was, start: '' }), null);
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
