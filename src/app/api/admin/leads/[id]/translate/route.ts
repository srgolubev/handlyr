import { NextResponse } from 'next/server';
import { canAsk, readChoice } from '@/lib/admin/ai';
import { AiError } from '@/lib/admin/aiError';
import { readLeads, saveTranslations } from '@/lib/admin/leadStore';
import { adminRoute, bad } from '@/lib/admin/thumbtackApi';
import { REQUEST, translateNext } from '@/lib/admin/translate';
import { UPSTREAM_FAILED } from '@/lib/admin/upstream';

type Ctx = { params: Promise<{ id: string }> };

/** Translates the next batch of messages and keeps it, so each one is translated once. */
export const POST = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  const { translations } = await readChoice();
  if (!canAsk(translations)) return bad('На сервере нет ключа Claude API', 503);
  const { id } = await params;
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  if (!lead) return bad('Лид не найден', 404);
  try {
    const done = await translateNext(lead, translations);
    const saved = done ? await saveTranslations(env, id, done.texts, REQUEST, done.details) : lead;
    return saved ? NextResponse.json({ lead: saved }) : bad('Лид не найден', 404);
  } catch (e) {
    if (e instanceof AiError) return bad(e.message, UPSTREAM_FAILED);
    throw e;
  }
});
