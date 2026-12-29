import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, mock, test } from 'node:test';

const dir = mkdtempSync(path.join(tmpdir(), 'stats-'));
Object.assign(process.env, { ADMIN_DATA_DIR: dir, JOBBER_CLIENT_ID: 'id', JOBBER_CLIENT_SECRET: 'secret', JOBBER_API_VERSION: '2000-01-01' });
let readStats: typeof import('./jobberStats').readStats;
before(async () => ({ readStats } = await import('./jobberStats')));
after(() => rmSync(dir, { recursive: true, force: true }));

const NOW = Date.parse('2026-12-29T17:00:00Z');
const list = (nodes: unknown[], next: string | null = null) => Response.json({ data: { list: { nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } } } });
const job = (id: string) => ({ id, startAt: '2026-12-05T05:00:00Z', createdAt: '2026-12-01T05:00:00Z', jobType: 'ONE_OFF', total: 80, client: { id: `c${id}` } });
const invoice = { issuedDate: null, createdAt: '2026-12-06T05:00:00Z', amounts: { paymentsTotal: 80 }, client: { id: 'c1' }, jobs: { nodes: [{ id: '1' }] } };
let invoices: () => Response;
let requests: number;

beforeEach(() => {
  mock.restoreAll();
  mock.method(console, 'error', () => {});
  requests = 0;
  writeFileSync(path.join(dir, 'jobber-tokens.json'), JSON.stringify({ access: 'a', refresh: 'r', expiresAt: Date.now() + 3600_000 }));
  globalThis.fetch = async (_url, init) => {
    requests++;
    const { query, variables } = JSON.parse(String(init!.body));
    if (query.includes('ReadInvoices')) return invoices();
    return variables.after ? list([job('2')]) : list([job('1')], 'more');
  };
});

test('refused invoices leave the clients, and are asked for again next time', async () => {
  invoices = () => Response.json({ errors: [{ message: 'hidden' }] });
  const stats = await readStats(NOW);
  assert.equal(stats.invoices, 'refused');
  assert.deepEqual([stats.months[0].income, stats.months[0].fresh], [null, 2]);
});

test('a throttled answer is not taken for a missing permission', async () => {
  invoices = () => Response.json({ errors: [{ extensions: { code: 'THROTTLED' } }] });
  assert.deepEqual((await readStats(NOW)).invoices, { error: 'Jobber просит подождать. Попробуйте через минуту' });
});

test('every page is read, and a full answer is kept for a while', async () => {
  invoices = () => list([invoice]);
  const stats = await readStats(NOW);
  assert.deepEqual(stats.months[0], { month: '2026-12', income: 80, fresh: 2, returning: 0, unbilled: { jobs: 1, total: 80 } });
  assert.equal(requests, 3);
  await readStats(NOW + 60_000);
  assert.equal(requests, 3);
  await readStats(NOW + 6 * 60_000);
  assert.equal(requests, 6);
});
