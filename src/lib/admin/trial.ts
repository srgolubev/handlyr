import 'server-only';
import { readChoice } from './ai';
import { AiError } from './aiError';
import { DEFAULT_MODEL } from './aiModels';
import { hasClaude } from './claude';
import { draftReply } from './draft';
import { readLeads, saveTrial } from './leadStore';
import type { Trial, TtEnv } from './leads';
import { isReady, profileOf, rulesFor } from './rules';
import { readSettings } from './settingsStore';

const FRESH = 60 * 60_000;
/** Leads being answered now: Thumbtack may repeat an event. One process, so memory is enough. */
const running = new Set<string>();

/**
 * Trial mode: writes down the first reply Claude would have sent to a new lead.
 * Nothing goes to Thumbtack from here. Always Claude: OpenAI doesn't say that a
 * ChatGPT plan may be used without the owner at the screen.
 */
export async function tryFirstReply(env: TtEnv, id: string): Promise<void> {
  const key = `${env}:${id}`;
  if (running.has(key) || !hasClaude()) return;
  running.add(key);
  try {
    const lead = (await readLeads(env)).leads.find((l) => l.id === id);
    if (!lead || lead.trial || lead.status !== 'open' || Date.now() - Date.parse(lead.createdAt) > FRESH) return;
    const settings = await readSettings();
    const profile = profileOf(lead);
    if (!profile || !settings[profile].trial) return;

    const save = (trial: Omit<Trial, 'at'>) => saveTrial(env, id, { ...trial, at: new Date().toISOString() });
    const by = rulesFor(lead);
    if (!by) return void (await save({ silent: 'Непонятно, по чьим правилам отвечать: это похоже на ремонт компьютеров.' }));
    const rules = settings[by].current;
    if (!isReady(rules)) return void (await save({ silent: 'Не заполнены настройки ответов.' }));
    try {
      // Another service may have answered already. Claude shouldn't see that: this is about its own first reply.
      const asked = { ...lead, messages: lead.messages.filter((m) => m.from === 'customer') };
      const { replies } = await readChoice();
      await save(await draftReply(asked, rules, replies.provider === 'claude' ? replies : DEFAULT_MODEL));
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      await save({ silent: e.message });
    }
  } catch (e) {
    console.error('Trial reply failed:', (e as Error).name);
  } finally {
    running.delete(key);
  }
}
