import { NextResponse } from 'next/server';
import { addApiPassword, dropApiPassword, WEBHOOK_USER } from '@/lib/admin/leadStore';
import { adminRoute, bad, createWebhook, isId, ThumbtackError } from '@/lib/admin/thumbtackApi';

/** Asks Thumbtack to send this business's leads, messages and reviews here. */
export const POST = (req: Request) => adminRoute(req, async (env) => {
  const body = await req.json().catch(() => null);
  if (!isId(body?.businessId)) return bad('Неверные данные');
  // Saved first, so the very first event is already accepted.
  const password = await addApiPassword(env, body.businessId);
  try {
    await createWebhook(env, body.businessId, WEBHOOK_USER, password);
  } catch (e) {
    // After a timeout the webhook may exist, so its password must stay.
    if (e instanceof ThumbtackError && e.status >= 400 && e.status < 500) await dropApiPassword(env, password);
    throw e;
  }
  return NextResponse.json({ ok: true });
});
