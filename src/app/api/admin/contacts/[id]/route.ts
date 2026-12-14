import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { parseFields } from '@/lib/admin/contacts';
import { updateContact } from '@/lib/admin/store';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = await refuse(req);
  if (no) return no;
  const parsed = parseFields(await req.json().catch(() => null));
  if ('error' in parsed) return NextResponse.json(parsed, { status: 400 });
  const contact = await updateContact((await params).id, parsed.fields);
  return contact
    ? NextResponse.json({ contact })
    : NextResponse.json({ error: 'Клиент не найден' }, { status: 404 });
}
