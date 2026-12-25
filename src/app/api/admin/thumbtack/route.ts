import { NextResponse } from 'next/server';
import { newWebhookPassword } from '@/lib/admin/leadStore';
import { adminRoute } from '@/lib/admin/thumbtackApi';

/** Creates a new password for hand-made webhooks. The previous one stops working at once. */
export const POST = (req: Request) =>
  adminRoute(req, async (env) => NextResponse.json({ password: await newWebhookPassword(env) }));
