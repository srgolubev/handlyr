import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SCHEDULE as S } from './schedule';
import { fits, freeSlots, nyTime, type Busy, type Drive } from './slots';

const HOUR = 3600_000;
const now = Date.parse('2026-12-26T12:00:00-05:00'); // Saturday
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00-05:00`);
const item = (from: string, to: string, date = '2026-12-29'): Busy => ({ start: at(date, from), end: at(date, to) });
const drive: Drive = () => 45;
const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const starts = (date: string, zip: string, busy: Busy[] = [], d = drive, s = S) =>
  freeSlots(busy, s, zip, now, d).filter((x) => day.format(x.start) === date).map((x) => hhmm.format(x.start));
const slotAt = (time: string, date = '2026-12-29') => ({ start: at(date, time), end: at(date, time) + 2 * HOUR });

const visit = item('16:00', '18:00'); // Tuesday

test('a visit leaves room for the drive to it and parking', () => {
  assert.deepEqual(starts('2026-12-29', '11201', [visit]), ['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00']);
});

test('the drive from the visit before and parking come first', () => {
  assert.equal(starts('2026-12-29', '11201', [item('10:00', '12:00')])[0], '13:00');
});

test('each side of a visit is asked in its own direction', () => {
  const oneWay: Drive = (_, way) => (way === 'from' ? 105 : 15);
  assert.deepEqual(starts('2026-12-29', '11201', [item('12:00', '13:00')], oneWay), ['15:00', '15:30', '16:00']);
  assert.equal(fits(slotAt('09:30'), [item('12:00', '13:00')], S, oneWay), 'ok');
});

test('only the nearest visits of the same day limit by travel', () => {
  const far = item('08:00', '09:00');
  const near = item('09:00', '10:00');
  const perVisit: Drive = (v) => (v.start === far.start ? 600 : 15);
  assert.equal(starts('2026-12-29', '11201', [far, near], perVisit)[0], '10:30');
  const lateNight = item('22:00', '23:30', '2026-12-28');
  const nextDay = item('00:30', '01:00', '2026-12-30');
  assert.deepEqual(starts('2026-12-29', '11201', [lateNight, nextDay], () => 1440), starts('2026-12-29', '11201'));
});

test('hours depend on the day and the ZIP code', () => {
  assert.equal(starts('2026-12-29', '11375-1234')[0], '09:30');
  assert.equal(starts('2026-12-29', '11375').at(-1), '16:30');
  assert.equal(starts('2026-12-29', '')[0], '10:00'); // unknown ZIP: narrower hours
  assert.equal(starts('2026-12-29', '').at(-1), '16:00');
  assert.equal(starts('2026-12-31', '11201')[0], '09:00');
  assert.equal(starts('2026-12-31', '11201').at(-1), '17:00'); // Thursday, ends by 19:00
  assert.equal(starts('2026-12-31', '11375').at(-1), '17:00');
});

test('not sooner than the notice, not past the horizon', () => {
  assert.equal(starts('2026-12-26', '11201')[0], '15:00');
  assert.notEqual(starts('2027-01-09', '11201').length, 0);
  assert.equal(starts('2027-01-10', '11201').length, 0);
});

test('an all-day item blocks every New York day it covers', () => {
  const allDay: Busy = { start: at('2026-12-29', '00:00'), end: at('2026-12-30', '00:00'), allDay: true };
  assert.deepEqual(starts('2026-12-29', '11201', [allDay]), []);
  assert.notEqual(starts('2026-12-28', '11201', [allDay]).length, 0);
  assert.notEqual(starts('2026-12-30', '11201', [allDay]).length, 0);
  const noLength: Busy = { start: at('2026-12-29', '00:00'), end: at('2026-12-29', '00:00'), allDay: true };
  assert.deepEqual(starts('2026-12-29', '11201', [noLength]), []);
  const twoDays: Busy = { start: at('2026-12-29', '00:00'), end: at('2026-12-30', '23:59'), allDay: true };
  assert.deepEqual(starts('2026-12-30', '11201', [twoDays]), []);
});

test('an item running past midnight blocks what it covers', () => {
  const long: Busy = { start: at('2026-12-28', '23:00'), end: at('2026-12-29', '12:00') };
  assert.equal(starts('2026-12-29', '11201', [long])[0], '13:00');
});

test('New York time, also when the clocks change', () => {
  assert.equal(nyTime('2027-03-14', 540), Date.parse('2027-03-14T13:00:00Z'));
  assert.equal(nyTime('2027-11-07', 540), Date.parse('2027-11-07T14:00:00Z'));
  assert.equal(nyTime('2026-12-29', 570), at('2026-12-29', '09:30'));
});

test('one chosen time is checked against the calendar and driving only', () => {
  assert.equal(fits(slotAt('15:30'), [visit], S, drive), 'overlap');
  assert.equal(fits(slotAt('13:30'), [visit], S, drive), 'travel');
  assert.equal(fits(slotAt('13:00'), [visit], S, drive), 'ok');
  assert.equal(fits(slotAt('22:00'), [], S, drive), 'ok'); // outside working hours
  assert.equal(fits(slotAt('09:00'), [{ ...item('00:00', '00:00'), allDay: true }], S, drive), 'overlap');
});

test('a chosen time that runs past midnight is checked on both days', () => {
  const late = slotAt('23:00'); // until 01:00
  const nextDay: Busy = { start: at('2026-12-30', '00:00'), end: at('2026-12-31', '00:00'), allDay: true };
  assert.equal(fits(late, [nextDay], S, drive), 'overlap');
  assert.equal(fits(late, [item('01:30', '02:00', '2026-12-30')], S, drive), 'travel');
  assert.equal(fits(late, [item('02:00', '03:00', '2026-12-30')], S, drive), 'ok');
  // Until midnight exactly, the next day isn't touched.
  assert.equal(fits(slotAt('22:00'), [nextDay], S, drive), 'ok');
});

test('a drive that is not a number is never enough time', () => {
  assert.equal(fits(slotAt('10:00'), [visit], S, () => NaN), 'travel');
  assert.equal(fits(slotAt('20:00'), [visit], S, () => NaN), 'travel');
});
