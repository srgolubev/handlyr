import { NextResponse } from 'next/server';
import { LEAD_STATUSES, stopAuto, type TtEnv } from '@/lib/admin/leads';
import { PROFILES } from '@/lib/admin/rules';
import { deleteLead, editLead, readLeads, updateLead } from '@/lib/admin/leadStore';
import { adminRoute, bad, isAuthorized, sendStatus, ThumbtackError } from '@/lib/admin/thumbtackApi';

type Ctx = { params: Promise<{ id: string }> };

/** Saves the change here first, so it isn't lost when Thumbtack fails. `problem` says what went wrong there. */
export const PATCH = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (body?.resend === true) return report(env, id);
  if (body?.stopAuto === true) {
    const lead = await editLead(env, id, (l) => stopAuto(l, 'Вы остановили автоответы в этом чате.'));
    return lead ? NextResponse.json({ lead }) : bad('Лид не найден', 404);
  }
  const rules = PROFILES.find((p) => p.id === body?.rules)?.id;
  if (rules) {
    const lead = await updateLead(env, id, { rules });
    return lead ? NextResponse.json({ lead }) : bad('Лид не найден', 404);
  }
  const status = LEAD_STATUSES.find((s) => s === body?.status && s !== 'archived');
  const answered = body?.answered === true ? true : undefined;
  if (!status && !answered) return bad('Неверные данные');
  const lostBy = status !== 'lost' ? undefined : body.lostBy === 'pro' ? 'pro' : 'customer';
  // Taking a lead out of the archive changes nothing for Thumbtack.
  const archived = (await readLeads(env)).leads.find((l) => l.id === id)?.status === 'archived';
  const reporting = status !== undefined && !(archived && status === 'open') && (await isAuthorized(env));
  const lead = await updateLead(env, id, { status, lostBy, answered, unsent: status && reporting });
  if (!lead) return bad('Лид не найден', 404);
  return reporting ? report(env, id) : NextResponse.json({ lead });
});

async function report(env: TtEnv, id: string): Promise<Response> {
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  if (!lead) return bad('Лид не найден', 404);
  let problem: string | undefined;
  try {
    await sendStatus(env, lead);
  } catch (e) {
    if (!(e instanceof ThumbtackError)) throw e;
    // 404: Thumbtack has no such lead, as with test ones. 409: a preset job, its status is kept by Thumbtack.
    // Trying again won't help with these.
    if (e.status !== 404 && e.status !== 409) return NextResponse.json({ lead, problem: e.message });
    problem = 'Thumbtack не принимает статус для этой заявки';
  }
  return NextResponse.json({ lead: (await updateLead(env, id, { unsent: false })) ?? lead, problem });
}

export const DELETE = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  await deleteLead(env, (await params).id);
  return NextResponse.json({ ok: true });
});
