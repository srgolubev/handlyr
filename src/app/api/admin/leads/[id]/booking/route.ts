import { NextResponse } from 'next/server';
import { book } from '@/lib/admin/booking';
import { parseBooking, readSaid } from '@/lib/admin/bookingForm';
import { jobberReady } from '@/lib/admin/jobberApi';
import { readLeads } from '@/lib/admin/leadStore';
import { isBookable } from '@/lib/admin/leads';
import { adminRoute, bad } from '@/lib/admin/thumbtackApi';

type Ctx = { params: Promise<{ id: string }> };

/** Schedules the visit in Jobber and confirms it to the customer, or goes on where the last attempt stopped. */
export const POST = (req: Request, { params }: Ctx) => adminRoute(req, async (env) => {
  if (env !== 'production') return bad('Тестовые заявки не попадают в Jobber');
  const { id } = await params;
  const lead = (await readLeads(env)).leads.find((l) => l.id === id);
  if (!lead) return bad('Лид не найден', 404);
  // A finished booking isn't refused: a page that missed the answer gets it again, and nothing is created.
  if (!isBookable(lead) && !lead.booking?.visitId) return bad('Эту заявку уже нельзя запланировать', 409);
  if (!(await jobberReady())) return bad('Сначала войдите в Jobber', 409);
  const body = await req.json().catch(() => null);
  const form = parseBooking(body?.form, lead.booking);
  if (typeof form === 'string') return bad(form);
  const [seen, read] = [body.seen, body.read].map((v) => (typeof v === 'string' ? v : ''));
  return NextResponse.json(await book(id, form, seen, read, readSaid(body.said)));
});
