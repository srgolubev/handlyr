import { NextResponse } from 'next/server';
import { LEAD_STATUSES } from '@/lib/admin/leads';
import { deleteLead, updateLead } from '@/lib/admin/leadStore';
import { adminRoute, bad } from '@/lib/admin/thumbtackApi';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  const body = await req.json().catch(() => null);
  const status = LEAD_STATUSES.find((s) => s === body?.status);
  const answered = body?.answered === true ? true : undefined;
  if (!status && !answered) return bad('Неверные данные');
  const lead = await updateLead(env, (await params).id, { status, answered });
  return lead ? NextResponse.json({ lead }) : bad('Лид не найден', 404);
});

export const DELETE = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  await deleteLead(env, (await params).id);
  return NextResponse.json({ ok: true });
});
