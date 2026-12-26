import { NextResponse } from 'next/server';
import { ClaudeError, hasClaude } from '@/lib/admin/claude';
import { readLeads, saveTranslations } from '@/lib/admin/leadStore';
import { adminRoute, bad } from '@/lib/admin/thumbtackApi';
import { REQUEST, translateNext } from '@/lib/admin/translate';

type Ctx = { params: Promise<{ id: string }> };

/** Translates the next batch of messages and keeps it, so each one is translated once. */
export const POST = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  if (!hasClaude()) return bad('На сервере нет ключа Claude API', 503);
  const { id } = await params;
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  if (!lead) return bad('Лид не найден', 404);
  try {
    const done = await translateNext(lead);
    const saved = Object.keys(done).length ? await saveTranslations(env, id, done, REQUEST) : lead;
    return saved ? NextResponse.json({ lead: saved }) : bad('Лид не найден', 404);
  } catch (e) {
    if (e instanceof ClaudeError) return bad(e.message, 502);
    throw e;
  }
});
