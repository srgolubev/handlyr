import { NextResponse } from 'next/server';
import { LEAD_STATUSES, markRead, stopAuto } from '@/lib/admin/leads';
import { PROFILES } from '@/lib/admin/rules';
import { deleteLead, editLead, readLeads, updateLead } from '@/lib/admin/leadStore';
import { reportStatus } from '@/lib/admin/report';
import { adminRoute, bad, isAuthorized } from '@/lib/admin/thumbtackApi';

type Ctx = { params: Promise<{ id: string }> };

/** Saves the change here first, so it isn't lost when Thumbtack fails. `problem` says what went wrong there. */
export const PATCH = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (body?.resend === true) {
    const known = (await readLeads(env)).leads.some((l) => l.id === id);
    return known ? NextResponse.json(await reportStatus(env, id)) : bad('Лид не найден', 404);
  }
  if (body?.stopAuto === true) {
    const lead = await editLead(env, id, (l) => {
      const over = stopAuto(l, 'Вы остановили автоответы в этом чате.');
      return over.auto ? { ...over, auto: { ...over.auto, off: true } } : over;
    });
    return lead ? NextResponse.json({ lead }) : bad('Лид не найден', 404);
  }
  if (typeof body?.read === 'string' && !Number.isNaN(Date.parse(body.read))) {
    const upTo = new Date(body.read).toISOString();
    const lead = await editLead(env, id, (l) => markRead(l, upTo));
    return lead ? NextResponse.json({ lead }) : bad('Лид не найден', 404);
  }
  if (body?.unread === true) {
    const lead = await editLead(env, id, (l) => ({ ...l, markedUnread: true }));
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
  return NextResponse.json(reporting ? await reportStatus(env, id) : { lead });
});

export const DELETE = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  await deleteLead(env, (await params).id);
  return NextResponse.json({ ok: true });
});
