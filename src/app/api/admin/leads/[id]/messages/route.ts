import { NextResponse } from 'next/server';
import { readLeads, updateLead } from '@/lib/admin/leadStore';
import { adminRoute, bad, fetchMessages, sendMessage } from '@/lib/admin/thumbtackApi';

type Ctx = { params: Promise<{ id: string }> };

const MAX = 16_384; // Thumbtack's limit.
const isKnown = async (env: Parameters<typeof readLeads>[0], id: string) => (await readLeads(env)).leads.some((l) => l.id === id);

/** Loads the whole conversation from Thumbtack and keeps what was missing. */
export const GET = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  const { id } = await params;
  if (!(await isKnown(env, id))) return bad('Лид не найден', 404);
  const lead = await updateLead(env, id, { messages: await fetchMessages(env, id) });
  return lead ? NextResponse.json({ lead }) : bad('Лид не найден', 404);
});

/** Sends a reply to the customer. */
export const POST = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) return bad('Напишите сообщение');
  if (text.length > MAX) return bad('Сообщение слишком длинное');
  if (!(await isKnown(env, id))) return bad('Лид не найден', 404);
  const sent = await sendMessage(env, id, text);
  const lead = await updateLead(env, id, { answered: true, wrote: true, messages: sent ? [sent] : [] });
  return lead ? NextResponse.json({ lead }) : bad('Сообщение отправлено, но лид уже удалён из админки', 404);
});
