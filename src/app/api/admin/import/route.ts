import { NextResponse } from 'next/server';
import { refuse } from '@/lib/admin/auth';
import { parseFields, type Contact } from '@/lib/admin/contacts';
import { importContacts, readContacts } from '@/lib/admin/store';

export async function POST(req: Request) {
  const no = await refuse(req);
  if (no) return no;
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body) || body.length > 2000) {
    return NextResponse.json({ error: 'Это не файл со списком клиентов' }, { status: 400 });
  }

  const incoming: Contact[] = [];
  for (const [i, raw] of body.entries()) {
    const parsed = parseFields(raw);
    const id = raw?.id;
    const sentAt = raw?.sentAt ?? '';
    const error =
      'error' in parsed
        ? parsed.error
        : typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || !parsed.fields.name || !parsed.fields.message
          ? 'Не хватает данных'
          : typeof sentAt !== 'string' || !/^(\d{4}-\d{2}-\d{2})?$/.test(sentAt)
            ? 'Неверная дата'
            : null;
    if (error || 'error' in parsed) {
      return NextResponse.json({ error: `Запись ${i + 1}: ${error}` }, { status: 400 });
    }
    incoming.push({
      phone: '', chatUrl: '', job: '', date: '', note: '', status: 'check',
      ...(parsed.fields as Pick<Contact, 'name' | 'message'>),
      id, sentAt,
    });
  }
  const added = await importContacts(incoming);
  return NextResponse.json({ added, contacts: await readContacts() });
}
