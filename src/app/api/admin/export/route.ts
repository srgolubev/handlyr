import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { readContacts } from '@/lib/admin/store';

export async function GET(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  return new NextResponse(JSON.stringify(await readContacts(), null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="handlyr-contacts.json"',
    },
  });
}
