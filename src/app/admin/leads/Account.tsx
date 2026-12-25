'use client';

import { useState } from 'react';
import { formatPhone, normalizePhone } from '@/lib/admin/contacts';
import type { TtEnv } from '@/lib/admin/leads';
import type { Business } from '@/lib/admin/thumbtackApi';
import { call } from '../api';

const LINK = 'inline-flex min-h-11 items-center text-primary-700 underline underline-offset-4 disabled:opacity-50';
const INPUT = 'min-h-11 min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 text-base';

const RESULTS: Record<string, string> = {
  nokeys: 'На сервере ещё нет ключей Thumbtack API.',
  signin: 'Вход в админку истёк. Войдите и повторите подключение.',
  state: 'Подключение устарело или начато в другом браузере. Попробуйте ещё раз.',
  denied: 'Вы не разрешили доступ в Thumbtack.',
  failed: 'Thumbtack не дал доступ. Попробуйте ещё раз. Причина записана в журнале сервера.',
};

/** Thumbtack API access: sign-in, lead delivery and work phones for each business. */
export default function Account({ env, authorized, result }: { env: TtEnv; authorized: boolean; result: string }) {
  const [businesses, setBusinesses] = useState<Business[] | null>(null);
  const [removing, setRemoving] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const query = `?env=${env}`;

  async function run(action?: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action?.();
      setRemoving('');
      const res = await fetch(`/api/admin/thumbtack/account${query}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Не удалось загрузить данные из Thumbtack');
      setBusinesses(body.businesses);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function addPhone(e: React.FormEvent<HTMLFormElement>, businessId: string) {
    e.preventDefault();
    const form = e.currentTarget;
    const { phone, name } = Object.fromEntries(new FormData(form));
    await run(async () => {
      await call(`/api/admin/thumbtack/phones${query}`, 'POST', { businessId, phone, name });
      form.reset();
    });
  }

  return (
    <section aria-label="Ответы через Thumbtack API" className="card mt-4 p-4 text-sm">
      <p>{authorized ? 'Вход в Thumbtack выполнен: можно отвечать клиентам отсюда.' : 'Чтобы отвечать клиентам отсюда, войдите в Thumbtack и разрешите доступ.'}</p>
      {result && RESULTS[result] && <p role="alert" className="mt-2 text-error">{RESULTS[result]}</p>}
      <div className="flex flex-wrap gap-x-5">
        {/* A plain link: this leaves the site, so Next must not prefetch it. */}
        <a href={`/api/admin/thumbtack/connect${query}`} className={authorized ? LINK : 'btn btn-md btn-secondary mt-3'}>
          {authorized ? 'Войти заново' : 'Войти в Thumbtack'}
        </a>
        {authorized && !businesses && (
          <button disabled={busy} onClick={() => run()} className={LINK}>{busy ? 'Загружаю…' : 'Профили и телефоны'}</button>
        )}
      </div>

      {businesses?.map((b) => (
        <div key={b.id} className="mt-3 border-t border-neutral-300 pt-3">
          <h2 className="font-heading text-base font-bold">{b.name}</h2>
          {b.receiving ? <p>Лиды приходят сюда.</p> : (
            <button disabled={busy} onClick={() => run(() => call(`/api/admin/thumbtack/webhooks${query}`, 'POST', { businessId: b.id }))} className="btn btn-sm btn-secondary my-2">
              Получать лиды сюда
            </button>
          )}
          <p className="mt-2 text-neutral-600">Рабочие телефоны, с которых вы звоните и пишете клиентам через номера Thumbtack:</p>
          <ul>
            {b.phones.map((p) => {
              const digits = normalizePhone(p.phone);
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-x-4">
                  <span>{digits.length === 10 ? formatPhone(digits) : p.phone}{p.name && ` · ${p.name}`}</span>
                  {removing === p.id ? (
                    <>
                      <button disabled={busy} onClick={() => run(() => call(`/api/admin/thumbtack/phones${query}`, 'DELETE', { businessId: b.id, phoneId: p.id }))} className={LINK}>Точно удалить</button>
                      <button onClick={() => setRemoving('')} className={LINK}>Отмена</button>
                    </>
                  ) : <button aria-label={`Удалить ${p.phone}`} onClick={() => setRemoving(p.id)} className={LINK}>Удалить</button>}
                </li>
              );
            })}
            {!b.phones.length && <li>Пока нет</li>}
          </ul>
          <form onSubmit={(e) => addPhone(e, b.id)} className="mt-2 flex flex-wrap gap-2">
            <input name="phone" type="tel" required placeholder="Телефон" aria-label="Телефон" className={INPUT} />
            <input name="name" maxLength={100} placeholder="Чей" aria-label="Чей телефон" className={INPUT} />
            <button disabled={busy} className="btn btn-sm btn-secondary">Добавить</button>
          </form>
        </div>
      ))}
      {error && <p role="alert" className="mt-2 text-error">{error}</p>}
    </section>
  );
}
