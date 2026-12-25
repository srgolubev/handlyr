import { NextResponse } from 'next/server';
import { normalizePhone } from '@/lib/admin/contacts';
import { addPhone, adminRoute, bad, isId, removePhone } from '@/lib/admin/thumbtackApi';

export const POST = (req: Request) => adminRoute(req, async (env) => {
  const body = await req.json().catch(() => null);
  const digits = normalizePhone(typeof body?.phone === 'string' ? body.phone : '');
  if (!isId(body?.businessId)) return bad('Неверные данные');
  if (digits.length !== 10) return bad('Нужен американский номер из 10 цифр');
  await addPhone(env, body.businessId, `+1${digits}`, typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '');
  return NextResponse.json({ ok: true });
});

export const DELETE = (req: Request) => adminRoute(req, async (env) => {
  const body = await req.json().catch(() => null);
  if (!isId(body?.businessId) || !isId(body?.phoneId)) return bad('Неверные данные');
  await removePhone(env, body.businessId, body.phoneId);
  return NextResponse.json({ ok: true });
});
