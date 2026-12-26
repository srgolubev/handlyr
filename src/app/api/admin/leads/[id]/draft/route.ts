import { NextResponse } from 'next/server';
import { canAsk, readChoice } from '@/lib/admin/ai';
import { AiError } from '@/lib/admin/aiError';
import { readTimes } from '@/lib/admin/calendar';
import { draftReply } from '@/lib/admin/draft';
import { jobberEnded, jobberReady } from '@/lib/admin/jobberApi';
import { readLeads } from '@/lib/admin/leadStore';
import { isReady, profileName, rulesFor } from '@/lib/admin/rules';
import { readSettings } from '@/lib/admin/settingsStore';
import { adminRoute, bad } from '@/lib/admin/thumbtackApi';
import { UPSTREAM_FAILED } from '@/lib/admin/upstream';

type Ctx = { params: Promise<{ id: string }> };

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Suggests a reply. Nothing is sent to the customer and nothing is stored. */
export const POST = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  const { replies } = await readChoice();
  if (!canAsk(replies)) return bad('На сервере нет ключа Claude API', 503);
  const { id } = await params;
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  if (!lead) return bad('Лид не найден', 404);
  const profile = rulesFor(lead);
  if (!profile) return bad('Выберите, по чьим правилам отвечать');
  const rules = (await readSettings())[profile].current;
  if (!isReady(rules)) return bad(`Заполните настройки ответов для ${profileName(profile)}`);
  const body = await req.json().catch(() => null);
  const times = await readTimes(lead);
  // Without Jobber there is nothing to warn about. A sign-in that ended is another matter.
  const expected = await Promise.all([jobberReady(), jobberEnded()]).then((is) => is.includes(true), () => true);
  try {
    const draft = await draftReply(lead, rules, replies, text(body?.wish, 1000), text(body?.current, 16_000), times?.slots ?? null, times?.busy);
    return NextResponse.json({ ...draft, ...(expected && !times && { noSchedule: true }) });
  } catch (e) {
    if (e instanceof AiError) return bad(e.message, UPSTREAM_FAILED);
    throw e;
  }
});
