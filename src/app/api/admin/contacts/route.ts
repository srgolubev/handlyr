import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { defaultMessage, parseFields } from '@/lib/admin/contacts';
import { addContact } from '@/lib/admin/store';

export async function POST(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const parsed = parseFields(await req.json().catch(() => null));
  if ('error' in parsed) return NextResponse.json(parsed, { status: 400 });
  const f = parsed.fields;
  if (!f.name || !f.phone) return NextResponse.json({ error: 'Укажите имя и телефон' }, { status: 400 });
  const contact = await addContact({
    name: f.name,
    phone: f.phone,
    chatUrl: '',
    job: f.job ?? '',
    date: f.date ?? '',
    message: f.message || defaultMessage(f.name, f.job ?? ''),
    note: f.note ?? '',
    status: 'ready',
  });
  return NextResponse.json({ contact });
}
