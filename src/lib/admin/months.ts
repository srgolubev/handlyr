// Income and clients by month. All months are New York months.
import { nyDate } from './slots';

export interface WorkedJob { id: string; clientId: string; startAt: string | null; createdAt: string; recurring: boolean; total: number }
export interface Bill { clientId: string; issuedAt: string | null; createdAt: string; paid: number; jobIds: string[] }

export interface Month {
  /** YYYY-MM. */
  month: string;
  /** Null when invoices can't be read. */
  income: number | null;
  /** Clients whose first work was in this month. */
  fresh: number;
  returning: number;
  /** Finished days' jobs that no invoice mentions. */
  unbilled: { jobs: number; total: number };
}

const monthOf = (at: string) => nyDate(Date.parse(at)).slice(0, 7);

function nextMonth(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, '0')}`;
}

/**
 * Money counts in the month of the work, not of the invoice: invoices are often written later, several at once.
 * A client counts in a month with paid work or with a job that has a price and whose day is over.
 * Newest month first. `bills` is null when invoices can't be read.
 */
export function byMonth(jobs: WorkedJob[], bills: Bill[] | null, now: number): Month[] {
  const today = nyDate(now);
  const thisMonth = today.slice(0, 7);
  const jobsById = new Map(jobs.map((j) => [j.id, j]));
  const income = new Map<string, number>(); // in cents
  const unbilled = new Map<string, { jobs: number; total: number }>();
  const clients = new Map<string, Set<string>>();
  const seen = (month: string, client: string) => {
    if (client) clients.set(month, (clients.get(month) ?? new Set()).add(client));
  };

  for (const bill of bills ?? []) {
    if (bill.paid <= 0) continue;
    // A repeating job starts once and is billed for months, so its own date says nothing.
    const job = bill.jobIds.map((id) => jobsById.get(id)).find((j) => j && !j.recurring);
    const worked = monthOf(job ? job.startAt ?? job.createdAt : bill.issuedAt ?? bill.createdAt);
    const month = worked > thisMonth ? thisMonth : worked; // paid ahead
    income.set(month, (income.get(month) ?? 0) + Math.round(bill.paid * 100));
    seen(month, bill.clientId);
  }

  const billed = new Set((bills ?? []).flatMap((b) => b.jobIds));
  for (const job of jobs) {
    if (!job.startAt || job.total <= 0 || nyDate(Date.parse(job.startAt)) >= today) continue;
    const month = monthOf(job.startAt);
    seen(month, job.clientId);
    if (!bills || billed.has(job.id)) continue;
    const sum = unbilled.get(month) ?? { jobs: 0, total: 0 };
    unbilled.set(month, { jobs: sum.jobs + 1, total: sum.total + job.total });
  }

  const months: Month[] = [];
  const known = new Set<string>();
  const first = [...clients.keys(), ...income.keys(), thisMonth].sort()[0];
  for (let month = first; month <= thisMonth; month = nextMonth(month)) {
    const all = [...(clients.get(month) ?? [])];
    const fresh = all.filter((c) => !known.has(c)).length;
    all.forEach((c) => known.add(c));
    months.push({
      month, income: bills ? (income.get(month) ?? 0) / 100 : null, fresh, returning: all.length - fresh,
      unbilled: unbilled.get(month) ?? { jobs: 0, total: 0 },
    });
  }
  return months.reverse();
}
