import { NextResponse } from 'next/server';
import { importLead, readLeads } from '@/lib/admin/leadStore';
import { adminRoute, bad, fetchLead, fetchMessages, isId } from '@/lib/admin/thumbtackApi';

export const GET = (req: Request) => adminRoute(req, async (env) => NextResponse.json(await readLeads(env)));

/** Loads a lead and its conversation from Thumbtack by the lead's number. */
export const POST = (req: Request) => adminRoute(req, async (env) => {
  const body = await req.json().catch(() => null);
  if (!isId(body?.id)) return bad('Неверный номер заявки');
  const lead = await fetchLead(env, body.id);
  return NextResponse.json({ lead: await importLead(env, lead, await fetchMessages(env, body.id)) });
});
