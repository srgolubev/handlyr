import { NextResponse } from 'next/server';
import { allowAttempt, checkPassword, clearAttempts, isConfigured, refuseNonJson, startSession } from '@/lib/admin/auth';

export async function POST(req: Request) {
  const bad = refuseNonJson(req);
  if (bad) return bad;
  if (!isConfigured()) return NextResponse.json({ error: 'Пароль ещё не задан на сервере' }, { status: 503 });

  // The site sits behind Cloudflare. This header can be forged by going around
  // it, which is why allowAttempt() also caps the total across all addresses.
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  if (!allowAttempt(ip)) {
    return NextResponse.json({ error: 'Слишком много попыток. Подождите 15 минут' }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const password = body?.password;
  if (typeof password !== 'string' || password.length > 200 || !(await checkPassword(password))) {
    return NextResponse.json({ error: 'Неверный пароль' }, { status: 401 });
  }
  clearAttempts(ip);
  await startSession();
  return NextResponse.json({ ok: true });
}
