import 'server-only';
import { JobberError, jobber } from './jobberApi';
import { byMonth, type Bill, type Month, type WorkedJob } from './months';

// Every job and invoice in Jobber, for the totals by month. Names, addresses and titles are never asked for.

const BUDGET = 25_000;
const MAX_PAGES = 40;
const KEEP = 5 * 60_000;

interface Page<N> { list: { nodes: N[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }
interface JobNode { id: string; startAt: string | null; createdAt: string; jobType: string; total: number; client: { id: string } | null }
interface InvoiceNode {
  issuedDate: string | null; createdAt: string;
  amounts: { paymentsTotal: number } | null;
  client: { id: string } | null;
  jobs: { nodes: { id: string }[] };
}

const JOBS = `query ReadJobs($after: String) {
  list: jobs(first: 100, after: $after) {
    nodes { id startAt createdAt jobType total client { id } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const INVOICES = `query ReadInvoices($after: String) {
  list: invoices(first: 50, after: $after) {
    nodes { issuedDate createdAt amounts { paymentsTotal } client { id } jobs(first: 5) { nodes { id } } }
    pageInfo { hasNextPage endCursor }
  }
}`;

/** All pages of a list. Throws rather than return a part of it. */
export async function readAll<N>(query: string, deadline: number): Promise<N[]> {
  const nodes: N[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { list }: Page<N> = await jobber<Page<N>>(query, { after }, Math.max(0, deadline - Date.now()));
    nodes.push(...list.nodes);
    if (!list.pageInfo.hasNextPage) return nodes;
    const endCursor: string | null = list.pageInfo.endCursor;
    if (!endCursor || endCursor === after) throw new JobberError('Jobber прислал список не полностью');
    after = endCursor;
  }
  throw new JobberError('В Jobber слишком много записей');
}

export interface Stats {
  months: Month[];
  /** Milliseconds. */
  readAt: number;
  /** Why there is no income: Jobber refused the invoices, or failed for the moment (then in its words). */
  invoices: 'ok' | 'refused' | { error: string };
}

let kept: Stats | null = null;

/** Throws a JobberError when even the jobs can't be read. */
export async function readStats(now = Date.now()): Promise<Stats> {
  if (kept && now - kept.readAt < KEEP) return kept;
  const deadline = Date.now() + BUDGET;
  // One after the other: Jobber limits how much may be asked for at once.
  const jobs = (await readAll<JobNode>(JOBS, deadline)).map((j): WorkedJob => ({
    id: j.id, clientId: j.client?.id ?? '', startAt: j.startAt, createdAt: j.createdAt, recurring: j.jobType === 'RECURRING', total: j.total,
  }));
  let bills: Bill[] | null = null;
  let invoices: Stats['invoices'] = 'ok';
  try {
    bills = (await readAll<InvoiceNode>(INVOICES, deadline)).map((i) => ({
      clientId: i.client?.id ?? '', issuedAt: i.issuedDate, createdAt: i.createdAt,
      paid: i.amounts?.paymentsTotal ?? 0, jobIds: i.jobs.nodes.map((j) => j.id),
    }));
  } catch (e) {
    if (!(e instanceof JobberError)) throw e;
    // No answer, too many questions or a failure on Jobber's side say nothing about the permission.
    const passing = e.status === 0 || e.status === 429 || e.status >= 500;
    invoices = passing ? { error: e.message } : 'refused';
  }
  const stats: Stats = { months: byMonth(jobs, bills, now), readAt: now, invoices };
  // Without invoices it isn't kept, so the income shows up right after the owner allows it.
  if (bills) kept = stats;
  return stats;
}
