import { NextResponse } from 'next/server';
import { endSession, refuse } from '@/lib/admin/auth';

export async function POST(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  await endSession();
  return NextResponse.json({ ok: true });
}
