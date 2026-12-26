import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { importLead, readLeads } from '@/lib/admin/leadStore';
import { adminRoute, bad, fetchLead, fetchMessages, isId } from '@/lib/admin/thumbtackApi';

/** The list can be large and is asked for often, so it's sent only when it isn't the one the page has `seen`. */
export const GET = (req: Request) => adminRoute(req, async (env) => {
  const data = await readLeads(env);
  const tag = createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16);
  const same = new URL(req.url).searchParams.get('seen') === tag;
  return NextResponse.json(same ? { tag } : { tag, data });
});

/** Loads a lead and its conversation from Thumbtack by the lead's number. */
export const POST = (req: Request) => adminRoute(req, async (env) => {
  const body = await req.json().catch(() => null);
  if (!isId(body?.id)) return bad('Неверный номер заявки');
  const lead = await fetchLead(env, body.id);
  return NextResponse.json({ lead: await importLead(env, lead, await fetchMessages(env, body.id)) });
});
