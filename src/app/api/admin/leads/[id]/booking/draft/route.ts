import { NextResponse } from 'next/server';
import { readChoice } from '@/lib/admin/ai';
import { checkTime, draftBooking } from '@/lib/admin/bookingDraft';
import { readForm } from '@/lib/admin/bookingForm';
import { jobberReady } from '@/lib/admin/jobberApi';
import { readLeads } from '@/lib/admin/leadStore';
import { isBookable } from '@/lib/admin/leads';
import { adminRoute, bad } from '@/lib/admin/thumbtackApi';

type Ctx = { params: Promise<{ id: string }> };

/** Fills the booking form from the chat. With a `form` it only checks its time again. Nothing is created or stored. */
export const POST = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  if (env !== 'production') return bad('Тестовые заявки не попадают в Jobber');
  const { id } = await params;
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  if (!lead) return bad('Лид не найден', 404);
  if (!isBookable(lead)) return bad('Эту заявку уже нельзя запланировать', 409);
  if (!(await jobberReady())) return bad('Сначала войдите в Jobber', 409);
  const body = await req.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return bad('Неверные данные');
  if (body.form === undefined) return NextResponse.json(await draftBooking(lead, (await readChoice()).replies));
  const form = readForm(body.form);
  return form ? NextResponse.json({ warning: await checkTime(form) }) : bad('Неверные данные');
});
