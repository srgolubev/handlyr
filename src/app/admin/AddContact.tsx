'use client';

import { useState } from 'react';
import { defaultMessage, type Contact } from '@/lib/admin/contacts';
import { call } from './api';

const FIELD = 'min-h-12 w-full rounded-xl border border-neutral-300 bg-white px-4 text-base font-normal';

export default function AddContact({ onAdded }: { onAdded: (c: Contact) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [job, setJob] = useState('');
  // null = follow the template; a string = the owner rewrote it.
  const [edited, setEdited] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const message = edited ?? defaultMessage(name, job);

  function close() {
    setOpen(false);
    setName(''); setPhone(''); setJob(''); setEdited(null); setError('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { contact } = await call<{ contact: Contact }>('/api/admin/contacts', 'POST', {
        name, phone, job, message,
        date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }),
      });
      onAdded(contact);
      close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return <button onClick={() => setOpen(true)} className="btn btn-md btn-outline-dark mt-4 w-full">Добавить клиента</button>;
  }
  return (
    <form onSubmit={submit} className="card mt-4 flex flex-col gap-3 p-4 text-sm font-medium">
      <label>Имя (по-английски)<input autoFocus required value={name} onChange={(e) => setName(e.target.value)} className={FIELD} /></label>
      <label>Телефон<input required type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={FIELD} /></label>
      <label>Что делали (по-английски)<input value={job} onChange={(e) => setJob(e.target.value)} placeholder="TV mounting" className={FIELD} /></label>
      <label>Сообщение<textarea required rows={5} value={message} onChange={(e) => setEdited(e.target.value)} className={`${FIELD} py-3`} /></label>
      {error && <p role="alert" className="text-error">{error}</p>}
      <div className="flex gap-2">
        <button disabled={busy} className="btn btn-sm btn-secondary disabled:opacity-60">Добавить</button>
        <button type="button" onClick={close} className="btn btn-sm">Отмена</button>
      </div>
    </form>
  );
}
