'use client';

import { useMemo, useRef, useState } from 'react';
import { STATUSES, type Contact, type ContactInput, type Status } from '@/lib/admin/contacts';
import AddContact from './AddContact';
import ContactCard from './ContactCard';
import { call } from './api';
import { turnOff } from './push';

const TABS: Record<Status, { label: string; hint: string }> = {
  ready: { label: 'Написать', hint: 'Работа сделана, можно просить отзыв. По 5–7 сообщений в день.' },
  check: { label: 'Проверить', hint: 'Пишите, только если точно были у клиента. Если нет, нажмите «Не был».' },
  later: { label: 'Позже', hint: 'Ещё не время: визит впереди или работа не закончена.' },
  sent: { label: 'Отправлено', hint: 'Ждём отзыв. Когда он появится в Google, отметьте это здесь.' },
  reviewed: { label: 'Есть отзыв', hint: 'Этим клиентам больше не пишем.' },
  skipped: { label: 'Убраны', hint: 'Работы не было или писать не нужно.' },
};

export default function ContactList({ initial, jobber }: { initial: Contact[]; jobber: React.ReactNode }) {
  const [contacts, setContacts] = useState(initial);
  const [tab, setTab] = useState<Status>('ready');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    const n = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
    contacts.forEach((c) => n[c.status]++);
    return n;
  }, [contacts]);

  // Search looks through every tab, so a client is found whatever their status.
  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const shown = contacts
    .filter((c) => (q ? c.name.toLowerCase().includes(q) || (digits.length > 2 && c.phone.includes(digits)) : c.status === tab))
    .sort((a, b) => (b.sentAt || b.date).localeCompare(a.sentAt || a.date));

  async function update(id: string, fields: Partial<ContactInput>) {
    const { contact } = await call<{ contact: Contact }>(`/api/admin/contacts/${id}`, 'PATCH', fields);
    setContacts((list) => list.map((c) => (c.id === id ? contact : c)));
  }

  async function importFile(file: File) {
    try {
      let rows: unknown;
      try {
        rows = JSON.parse(await file.text());
      } catch {
        throw new Error('Это не файл со списком клиентов');
      }
      const res = await call<{ added: number; contacts: Contact[] }>('/api/admin/import', 'POST', rows);
      setContacts(res.contacts);
      setNotice(`Добавлено клиентов: ${res.added}`);
    } catch (err) {
      setNotice((err as Error).message);
    }
  }

  async function logout() {
    try {
      await turnOff().catch(() => {}); // Signing out matters more.
      await call('/api/admin/logout', 'POST');
      window.location.reload();
    } catch (err) {
      setNotice((err as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <header className="flex items-center justify-between gap-4">
        <h1 className="font-heading text-2xl font-extrabold text-primary-800">Просьбы об отзыве</h1>
        <button onClick={logout} className="min-h-11 px-2 text-sm text-neutral-600 underline underline-offset-4">Выйти</button>
      </header>

      <AddContact
        onAdded={(c) => {
          setContacts((list) => [c, ...list]);
          setQuery('');
          setTab('ready');
        }}
      />
      {jobber}

      <input
        type="search" value={query} onChange={(e) => setQuery(e.target.value)}
        placeholder="Найти по имени или телефону" aria-label="Найти по имени или телефону"
        className="mt-4 min-h-12 w-full rounded-xl border border-neutral-300 bg-white px-4 text-base"
      />

      <nav aria-label="Статусы" className="mt-4 flex flex-wrap gap-2">
        {STATUSES.map((s) => {
          const active = !q && s === tab;
          return (
            <button
              key={s} aria-pressed={active}
              onClick={() => { setTab(s); setQuery(''); }}
              className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${
                active ? 'border-primary-800 bg-primary-800 text-white' : 'border-neutral-300 bg-white text-neutral-600'
              }`}
            >
              {TABS[s].label} {counts[s]}
            </button>
          );
        })}
      </nav>

      <p className="mt-4 text-sm text-neutral-600">{q ? `Найдено: ${shown.length}` : TABS[tab].hint}</p>

      <ul className="mt-3 flex flex-col gap-3">
        {shown.map((c) => (
          <ContactCard key={c.id} contact={c} statusLabel={q ? TABS[c.status].label : ''} onUpdate={update} />
        ))}
      </ul>
      {!shown.length && (
        <p className="py-10 text-center text-neutral-600">
          {contacts.length ? 'Здесь никого нет' : 'Список пуст. Загрузите файл со списком клиентов ниже.'}
        </p>
      )}

      <footer className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-neutral-200 pt-4 text-sm">
        <button onClick={() => fileRef.current?.click()} className="min-h-11 text-primary-700 underline underline-offset-4">
          Загрузить список
        </button>
        <a href="/api/admin/export" download className="inline-flex min-h-11 items-center text-primary-700 underline underline-offset-4">
          Скачать копию
        </a>
        <input
          ref={fileRef} type="file" accept=".json,application/json" hidden aria-label="Файл со списком клиентов"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importFile(file);
          }}
        />
        <span role="status" className="text-neutral-600">{notice}</span>
      </footer>
    </div>
  );
}
