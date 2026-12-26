import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DEFAULT_SCHEDULE, parseSchedule } from './schedule';

const dir = mkdtempSync(path.join(tmpdir(), 'schedule-'));
process.env.ADMIN_DATA_DIR = dir;

let store: typeof import('./scheduleStore');
before(async () => { store = await import('./scheduleStore'); });
after(() => rmSync(dir, { recursive: true, force: true }));

test('the defaults are valid', () => {
  assert.deepEqual(parseSchedule(DEFAULT_SCHEDULE), DEFAULT_SCHEDULE);
  assert.deepEqual(parseSchedule({ ...DEFAULT_SCHEDULE, extra: 1 }), DEFAULT_SCHEDULE);
});

test('wrong values are rejected', () => {
  const wrong: Record<string, unknown>[] = [
    { early: { from: 1080, to: 600 } }, { nearby: { from: 600, to: 600 } }, { late: { from: 540.5, to: 1140 } },
    { late: { from: -1, to: 1140 } }, { late: { from: 540, to: 1441 } }, { early: null }, { early: { from: '600', to: 1080 } },
    { nearbyZips: ['1137'] }, { nearbyZips: ['11375-1234'] }, { nearbyZips: Array(51).fill('11375') }, { nearbyZips: '11375' },
    { duration: 29 }, { duration: 721 }, { horizonDays: 0 }, { horizonDays: 61 },
    { parking: -1 }, { unknownTravel: 1441 }, { notice: 1.5 }, { notice: null }, { autoOffers: 'yes' },
  ];
  for (const part of wrong) assert.equal(parseSchedule({ ...DEFAULT_SCHEDULE, ...part }), null, JSON.stringify(part));
  assert.equal(parseSchedule(null), null);
});

test('saved settings are read back; without a file the defaults apply', async () => {
  assert.deepEqual(await store.readSchedule(), DEFAULT_SCHEDULE);
  const next = { ...DEFAULT_SCHEDULE, parking: 20, nearbyZips: [], autoOffers: true };
  assert.deepEqual(await store.saveSchedule(next), next);
  assert.deepEqual(await store.readSchedule(), next);
});

test('offers in automatic replies are off until switched on', async () => {
  assert.equal(DEFAULT_SCHEDULE.autoOffers, false);
  const { autoOffers, ...old } = DEFAULT_SCHEDULE;
  assert.deepEqual(parseSchedule(old), { ...old, autoOffers });
  writeFileSync(path.join(dir, 'schedule.json'), JSON.stringify({ ...old, parking: 20 }));
  assert.deepEqual(await store.readSchedule(), { ...old, parking: 20, autoOffers: false });
});
