import { NextResponse } from 'next/server';
import { ClaudeError, hasClaude } from '@/lib/admin/claude';
import { draftReply } from '@/lib/admin/draft';
import { readLeads } from '@/lib/admin/leadStore';
import { isReady, profileName, rulesFor } from '@/lib/admin/rules';
import { readSettings } from '@/lib/admin/settingsStore';
import { adminRoute, bad } from '@/lib/admin/thumbtackApi';

type Ctx = { params: Promise<{ id: string }> };

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Suggests a reply. Nothing is sent to the customer and nothing is stored. */
export const POST = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  if (!hasClaude()) return bad('На сервере нет ключа Claude API', 503);
  const { id } = await params;
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  if (!lead) return bad('Лид не найден', 404);
  const profile = rulesFor(lead);
  if (!profile) return bad('Выберите, по чьим правилам отвечать');
  const rules = (await readSettings())[profile].current;
  if (!isReady(rules)) return bad(`Заполните настройки ответов для ${profileName(profile)}`);
  const body = await req.json().catch(() => null);
  try {
    return NextResponse.json(await draftReply(lead, rules, text(body?.wish, 1000), text(body?.current, 16_000)));
  } catch (e) {
    if (e instanceof ClaudeError) return bad(e.message, 502);
    throw e;
  }
});
