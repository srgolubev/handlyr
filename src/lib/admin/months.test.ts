import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byMonth, type Bill, type WorkedJob } from './months';

const NOW = Date.parse('2026-12-29T17:00:00Z');
const job = (id: string, clientId: string, day: string | null, change: Partial<WorkedJob> = {}): WorkedJob =>
  ({ id, clientId, startAt: day && `${day}T05:00:00Z`, createdAt: '2026-11-11T14:00:00Z', recurring: false, total: 100, ...change });
const bill = (clientId: string, paid: number, jobIds: string[], change: Partial<Bill> = {}): Bill =>
  ({ clientId, paid, jobIds, issuedAt: '2026-12-21T00:46:00Z', createdAt: '2026-12-21T00:46:00Z', ...change });
const pick = (months: ReturnType<typeof byMonth>, month: string) => months.find((m) => m.month === month)!;

test('money goes to the month of the work, not of the invoice', () => {
  const months = byMonth([job('1', 'a', '2026-10-08')], [bill('a', 160.1, ['1'])], NOW);
  assert.deepEqual(months.map((m) => [m.month, m.income]), [['2026-12', 0], ['2026-11', 0], ['2026-10', 160.1]]);
});

test('a job without a day counts when it was created, an invoice without a job when it was issued', () => {
  const months = byMonth([job('1', 'a', null)], [bill('a', 138, ['1']), bill('b', 50, [])], NOW);
  assert.equal(pick(months, '2026-11').income, 138);
  assert.equal(pick(months, '2026-12').income, 50);
});

test('a repeating job is counted by its invoices', () => {
  const months = byMonth([job('1', 'a', '2026-10-08', { recurring: true })], [bill('a', 50, ['1'])], NOW);
  assert.equal(pick(months, '2026-12').income, 50);
});

test('a client is new once, and once per month', () => {
  const jobs = [job('1', 'a', '2026-11-02'), job('2', 'a', '2026-11-20'), job('3', 'a', '2026-12-05'), job('4', 'b', '2026-12-06')];
  const months = byMonth(jobs, [], NOW);
  assert.deepEqual([pick(months, '2026-11').fresh, pick(months, '2026-11').returning], [1, 0]);
  assert.deepEqual([pick(months, '2026-12').fresh, pick(months, '2026-12').returning], [1, 1]);
});

test('jobs of today or later, without a price or without a day are not work yet', () => {
  const jobs = [job('1', 'a', '2026-12-29'), job('2', 'b', '2027-01-05'), job('3', 'c', '2026-12-07', { total: 0 }), job('4', 'd', null)];
  const [month, ...rest] = byMonth(jobs, [], NOW);
  assert.deepEqual([month.fresh, month.returning, month.unbilled.jobs, rest.length], [0, 0, 0, 0]);
});

test('unbilled jobs are those no invoice mentions, an unpaid one included', () => {
  const months = byMonth([job('1', 'a', '2026-12-01'), job('2', 'b', '2026-12-02')], [bill('a', 0, ['1'])], NOW);
  assert.deepEqual(months[0].unbilled, { jobs: 1, total: 100 });
  assert.equal(months[0].income, 0);
});

test('the month is New York\'s', () => {
  const months = byMonth([], [bill('a', 10, [], { issuedAt: '2026-12-01T03:00:00Z' })], NOW);
  assert.equal(pick(months, '2026-11').income, 10);
});

test('money paid ahead counts now', () => {
  assert.equal(byMonth([job('1', 'a', '2027-01-05')], [bill('a', 70, ['1'])], NOW)[0].income, 70);
});

test('without invoices there are clients but no income', () => {
  const [month] = byMonth([job('1', 'a', '2026-12-01')], null, NOW);
  assert.deepEqual(month, { month: '2026-12', income: null, fresh: 1, returning: 0, unbilled: { jobs: 0, total: 0 } });
});
