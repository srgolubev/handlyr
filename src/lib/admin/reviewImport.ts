import 'server-only';
import { normalizePhone } from './contacts';
import { JobberError, jobberReady } from './jobberApi';
import { readAll } from './jobberStats';
import { jsonFile } from './jsonFile';
import { readLeads } from './leadStore';
import { checkText, isClosed, newClients, type Check, type JobRecord } from './newClients';
import { addMissing } from './store';

// Closed Jobber jobs of new clients go to the review-request list. Only reads from Jobber, and sends nothing to anybody.

const MINUTE = 60_000;
const BUDGET = MINUTE;

const JOBS = `query ReadClosedJobs($after: String) {
  list: jobs(first: 50, after: $after) {
    nodes {
      id title startAt createdAt completedAt jobStatus total
      client { id name phones { number normalizedPhoneNumber primary } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const file = jsonFile<Check | null>('review-import.json', () => null);
/** Null before the first check. */
export const readCheck = file.read;

const save = (change: (before: Check) => Check) => file.locked(async () => file.write(change((await file.read()) ?? {})));

/** The line on the page, null when Jobber isn't connected. Empty when there is nothing to say or it can't be read: the list matters more. */
export async function checkLine(): Promise<string | null> {
  try {
    return (await jobberReady()) ? checkText((await readCheck()) ?? {}, Date.now()) : null;
  } catch (e) {
    console.error('Review import line failed:', (e as Error).name);
    return '';
  }
}

/** Numbers Thumbtack gave out instead of the customers' own. */
async function relayPhones(): Promise<Set<string>> {
  const all = await Promise.all([readLeads('production'), readLeads('staging')]);
  return new Set(all.flatMap(({ leads }) => leads.map((l) => normalizePhone(l.phone))));
}

async function run(): Promise<void> {
  try {
    if (!(await jobberReady())) return;
    try {
      const jobs = await readAll<JobRecord>(JOBS, Date.now() + BUDGET);
      const relays = await relayPhones();
      let refused = 0;
      const added = await addMissing((list) => {
        const found = newClients(jobs, list, relays);
        refused = found.refused;
        return found.added;
      });
      const at = new Date().toISOString();
      await save(({ last }) => ({ checkedAt: at, closed: jobs.filter(isClosed).length, added, last: added ? { at, added } : last }));
      if (added) console.log(`Review list: ${added} added from Jobber`);
      if (refused) console.error(`Review list: ${refused} refused`);
    } catch (e) {
      const known = e instanceof JobberError;
      if (!known) console.error('Review import failed:', (e as Error).name);
      await save((before) => ({ ...before, error: known ? e.message : 'Ошибка на сайте' }));
    }
  } catch (e) {
    console.error('Review import failed:', (e as Error).name);
  }
}

// Shared through globalThis: the server may load this module more than once.
const shared = globalThis as typeof globalThis & { __reviewImport?: Promise<void>; __reviewImportTimers?: NodeJS.Timeout[] };

/** Checks Jobber once. Never throws. A call during a run joins it. */
export function importReviews(): Promise<void> {
  return (shared.__reviewImport ??= run().finally(() => { shared.__reviewImport = undefined; }));
}

/** Called once when the server starts. */
export function startReviewImport(): void {
  shared.__reviewImportTimers?.forEach(clearTimeout);
  shared.__reviewImportTimers = [setTimeout(importReviews, MINUTE), setInterval(importReviews, 60 * MINUTE)];
}
