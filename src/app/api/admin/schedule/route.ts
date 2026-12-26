import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { parseSchedule } from '@/lib/admin/schedule';
import { saveSchedule } from '@/lib/admin/scheduleStore';

export async function PUT(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  const schedule = parseSchedule(body?.schedule);
  if (!schedule) {
    return NextResponse.json({ error: 'Проверьте значения: начало раньше конца, ZIP из 5 цифр (не больше 50), визит 30–720 минут, горизонт 1–60 дней, остальное 0–1440 минут' }, { status: 400 });
  }
  return NextResponse.json({ saved: await saveSchedule(schedule) });
}
