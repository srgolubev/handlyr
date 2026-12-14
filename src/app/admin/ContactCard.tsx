'use client';

import { useState } from 'react';
import { formatPhone, smsHref, type Contact, type ContactInput, type Status } from '@/lib/admin/contacts';

const ACTIONS: Record<Status, { label: string; to: Status }[]> = {
  ready: [{ label: 'Отправлено', to: 'sent' }, { label: 'Позже', to: 'later' }, { label: 'Убрать', to: 'skipped' }],
  check: [{ label: 'Отправлено', to: 'sent' }, { label: 'Позже', to: 'later' }, { label: 'Не был', to: 'skipped' }],
  later: [{ label: 'Пора писать', to: 'ready' }, { label: 'Убрать', to: 'skipped' }],
  sent: [{ label: 'Есть отзыв', to: 'reviewed' }, { label: 'Не отправлял', to: 'ready' }],
  reviewed: [{ label: 'Вернуть в список', to: 'ready' }],
  skipped: [{ label: 'Вернуть в список', to: 'ready' }],
};

const day = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });

const QUIET = 'min-h-11 rounded-lg px-3 text-sm font-medium text-primary-700 hover:bg-neutral-100 disabled:opacity-50';

export default function ContactCard({ contact: c, statusLabel, onUpdate }: {
  contact: Contact;
  statusLabel: string;
  onUpdate: (id: string, fields: Partial<ContactInput>) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(fields: Partial<ContactInput>) {
    setBusy(true);
    setError('');
    try {
      await onUpdate(c.id, fields);
      setEditing(false);
      setOpened(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(c.message);
      setCopied(true);
    } catch {
      setError('Не удалось скопировать. Выделите текст вручную');
    }
  }

  const canWrite = c.status === 'ready' || c.status === 'check';
  const meta = [statusLabel, formatPhone(c.phone), c.date && day(c.date), c.sentAt && `отправлено ${day(c.sentAt)}`];

  return (
    <li className="card p-4">
      <h2 className="font-heading text-lg font-bold">{c.name}</h2>
      <p className="text-sm text-neutral-600">{meta.filter(Boolean).join(' · ')}</p>
      {c.job && <p className="text-sm text-neutral-600">{c.job}</p>}
      {c.note && <p className="mt-1 text-sm text-accent-700">{c.note}</p>}

      {editing ? (
        <form
          className="mt-3 flex flex-col gap-3 text-sm font-medium"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void save({ phone: String(f.get('phone')), message: String(f.get('message')) });
          }}
        >
          <label>Телефон
            <input name="phone" type="tel" defaultValue={formatPhone(c.phone)} className="min-h-12 w-full rounded-xl border border-neutral-300 px-4 text-base font-normal" />
          </label>
          <label>Сообщение
            <textarea name="message" required rows={6} defaultValue={c.message} className="w-full rounded-xl border border-neutral-300 px-4 py-3 text-base font-normal" />
          </label>
          <div className="flex gap-2">
            <button disabled={busy} className="btn btn-sm btn-secondary disabled:opacity-60">Сохранить</button>
            <button type="button" onClick={() => setEditing(false)} className="btn btn-sm">Отмена</button>
          </div>
        </form>
      ) : (
        <>
          {c.status !== 'reviewed' && c.status !== 'skipped' && (
            <p className="mt-2 text-[15px] leading-relaxed [overflow-wrap:anywhere]">{c.message}</p>
          )}
          {canWrite && (c.phone ? (
            <a href={smsHref(c.phone, c.message)} onClick={() => setOpened(true)} className="btn btn-md btn-secondary mt-3 w-full">Написать</a>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              <button onClick={copy} className="btn btn-md btn-outline-dark flex-1">{copied ? 'Скопировано' : 'Скопировать текст'}</button>
              {c.chatUrl && (
                <a href={c.chatUrl} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)} className="btn btn-md btn-secondary flex-1">Открыть чат</a>
              )}
            </div>
          ))}
          {canWrite && opened ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-primary-100 p-3">
              <span className="text-sm font-semibold">Отправили сообщение?</span>
              <button disabled={busy} onClick={() => save({ status: 'sent' })} className="btn btn-sm btn-secondary">Да</button>
              <button onClick={() => setOpened(false)} className="btn btn-sm">Нет</button>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1">
              {ACTIONS[c.status].map((a) => (
                <button key={a.to} disabled={busy} onClick={() => save({ status: a.to })} className={QUIET}>{a.label}</button>
              ))}
              {c.status !== 'reviewed' && c.status !== 'skipped' && (
                <button onClick={() => setEditing(true)} className={QUIET}>Изменить</button>
              )}
            </div>
          )}
        </>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}
    </li>
  );
}
