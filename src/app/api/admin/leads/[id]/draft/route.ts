import { NextResponse } from 'next/server';
import { canDraft, DraftError, draftReply } from '@/lib/admin/draft';
import { draftFit } from '@/lib/admin/leads';
import { readLeads } from '@/lib/admin/leadStore';
import { adminRoute, bad } from '@/lib/admin/thumbtackApi';

type Ctx = { params: Promise<{ id: string }> };

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Suggests a reply. Nothing is sent to the customer and nothing is stored. */
export const POST = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  if (!canDraft()) return bad('На сервере нет ключа Claude API', 503);
  const { id } = await params;
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  if (!lead) return bad('Лид не найден', 404);
  if (draftFit(lead) === 'no') return bad('Для этого профиля ещё нет правил ответов');
  const body = await req.json().catch(() => null);
  try {
    return NextResponse.json(await draftReply(lead, text(body?.wish, 1000), text(body?.current, 16_000)));
  } catch (e) {
    if (e instanceof DraftError) return bad(e.message, 502);
    throw e;
  }
});
