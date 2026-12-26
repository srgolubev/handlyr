import 'server-only';
import type { Lead, TtEnv } from './leads';
import { readLeads, updateLead } from './leadStore';
import { sendStatus, ThumbtackError } from './thumbtackApi';

/** Tells Thumbtack the status saved here. `problem` says what went wrong there. */
export async function reportStatus(env: TtEnv, id: string): Promise<{ lead: Lead; problem?: string }> {
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  if (!lead) throw new ThumbtackError('Лид не найден', 404);
  let problem: string | undefined;
  try {
    await sendStatus(env, lead);
  } catch (e) {
    if (!(e instanceof ThumbtackError)) throw e;
    // 404: Thumbtack has no such lead, as with test ones. 409: a preset job, its status is kept by Thumbtack.
    // Trying again won't help with these.
    if (e.status !== 404 && e.status !== 409) return { lead, problem: e.message };
    problem = 'Thumbtack не принимает статус для этой заявки';
  }
  return { lead: (await updateLead(env, id, { unsent: false })) ?? lead, problem };
}
