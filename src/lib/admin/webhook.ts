import 'server-only';
import { NextResponse } from 'next/server';
import { parseEvent, type TtEnv } from './leads';
import { checkWebhookAuth, saveEvent } from './leadStore';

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
  return NextResponse.json({ ok: true });
}
