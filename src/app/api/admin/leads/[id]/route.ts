import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { LEAD_STATUSES } from '@/lib/admin/leads';
import { deleteLead, updateLead } from '@/lib/admin/leadStore';

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const status = LEAD_STATUSES.find((s) => s === body?.status);
  const answered = body?.answered === true ? true : undefined;
  if (!status && !answered) return NextResponse.json({ error: 'Неверные данные' }, { status: 400 });
  const lead = await updateLead((await params).id, { status, answered });
  return lead ? NextResponse.json({ lead }) : NextResponse.json({ error: 'Лид не найден' }, { status: 404 });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const no = await refuse(req);
  if (no) return no;
  await deleteLead((await params).id);
  return NextResponse.json({ ok: true });
}
