import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { newWebhookPassword } from '@/lib/admin/leadStore';

/** Creates a new webhook password. The previous one stops working at once. */
export async function POST(req: Request) {
  return (await refuse(req)) ?? NextResponse.json({ password: await newWebhookPassword() });
}
