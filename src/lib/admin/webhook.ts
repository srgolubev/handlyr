import 'server-only';
import { after, NextResponse } from 'next/server';
import { planReply, runAutopilot } from './autopilot';
import { parseEvent, type TtEnv } from './leads';
import { notifyEvent } from './notify';
import { checkWebhookAuth, saveEvent } from './leadStore';
import { tryFirstReply } from './trial';

const MAX_BYTES = 1_000_000;

// Thumbtack retries only on 5xx and timeouts, and shows every other error in
// the webhook's "Recent deliveries". So a failed save must surface as a 500.
export async function receiveWebhook(req: Request, env: TtEnv): Promise<Response> {
  if (!(await checkWebhookAuth(env, req.headers.get('authorization')))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (Number(req.headers.get('content-length')) > MAX_BYTES) {
    return NextResponse.json({ error: 'Too large' }, { status: 413 });
  }
  const event = parseEvent(await req.json().catch(() => null), new Date().toISOString());
  if (!event) return NextResponse.json({ error: 'Unknown event format' }, { status: 422 });
  await saveEvent(env, event);
  const automatic = await planReply(env, event);
  // After the response: Thumbtack waits only a few seconds, Claude may need longer.
  after(async () => {
    const told = notifyEvent(env, event);
    if (event.kind === 'lead' && !automatic) await tryFirstReply(env, event.lead.id);
    await runAutopilot();
    await told;
  });
  return NextResponse.json({ ok: true });
}
