import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { parseTheme } from '@/lib/admin/theme';
import { saveTheme } from '@/lib/admin/themeStore';

export async function PUT(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const theme = parseTheme((await req.json().catch(() => null))?.theme);
  if (!theme) return NextResponse.json({ error: 'Неверные данные' }, { status: 400 });
  await saveTheme(theme);
  return NextResponse.json({ theme });
}
