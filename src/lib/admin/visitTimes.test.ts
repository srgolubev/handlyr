import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visitTimes } from './visitTimes';

const slot = (date: string, from: string, to: string, zone = '-05:00') =>
  ({ start: new Date(`${date}T${from}:00${zone}`).toISOString(), end: to && new Date(`${date}T${to}:00${zone}`).toISOString() });

test('a week of whole days is one line', () => {
  assert.deepEqual(visitTimes([24, 25, 26, 27, 28, 29, 30].map((d) => slot(`2026-12-${d}`, '00:00', '23:59'))), ['24–30 дек., весь день']);
});
test('a run over the end of a month names both months', () => {
  assert.deepEqual(visitTimes(['2026-12-31', '2027-01-01'].map((d) => slot(d, '10:00', '12:00'))), ['31 дек. – 1 янв., 10:00–12:00']);
});
test('a gap or other hours start a new line', () => {
  assert.deepEqual(visitTimes([slot('2026-12-24', '09:00', '12:00'), slot('2026-12-26', '09:00', '12:00'), slot('2026-12-26', '15:00', '')]),
    ['24 дек., 09:00–12:00', '26 дек., 09:00–12:00', '26 дек., 15:00']);
});
test('two windows a day keep their own runs', () => {
  assert.deepEqual(visitTimes(['2026-12-24', '2026-12-25'].flatMap((d) => [slot(d, '09:00', '12:00'), slot(d, '15:00', '18:00')])),
    ['24–25 дек., 09:00–12:00', '24–25 дек., 15:00–18:00']);
});
test('the clock change does not break a run', () => {
  assert.deepEqual(visitTimes([slot('2027-03-13', '10:00', '12:00'), slot('2027-03-14', '10:00', '12:00', '-04:00'), slot('2027-03-15', '10:00', '12:00', '-04:00')]),
    ['13–15 мар., 10:00–12:00'.replace('мар.', new Date('2027-03-15').toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'short' }).slice(3))]);
});
