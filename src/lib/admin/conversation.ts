import 'server-only';
import { mergeMessages, type Lead, type TtEnv } from './leads';
import { editLead } from './leadStore';
import { fetchMessages } from './thumbtackApi';

/** The lead with the conversation as it is in Thumbtack now. Null when the lead is gone. */
export async function reread(env: TtEnv, id: string): Promise<Lead | null> {
  const messages = await fetchMessages(env, id);
  return editLead(env, id, (l) => {
    const merged = mergeMessages(l.messages, messages);
    return merged === l.messages ? l : { ...l, messages: merged };
  });
}
