'use client';

import { useState } from 'react';
import { call } from '../api';
import { when } from './format';

export default function Connection({ connected, url, user, lastEventAt, endpoint }: {
  connected: boolean;
  /** Where Thumbtack should send events. */
  url: string;
  user: string;
  lastEventAt: string;
  /** Our API for creating a password. */
  endpoint: string;
}) {
  const [password, setPassword] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = connected || password !== '';

  async function create() {
    setBusy(true);
    setError('');
    try {
      setPassword((await call<{ password: string }>(endpoint, 'POST')).password);
      setConfirming(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Связь с Thumbtack" className="card mt-4 p-4 text-sm">
      <p>
        {lastEventAt ? `Последнее событие из Thumbtack: ${when(lastEventAt)}`
          : ready ? 'Пароль создан, но из Thumbtack ещё ничего не приходило.'
            : 'Thumbtack ещё не подключён.'}
      </p>
      {password && (
        <div className="mt-3 rounded-xl bg-primary-100 p-3">
          <p className="font-semibold">Вставьте это в форму вебхука на Thumbtack. Пароль показан один раз.</p>
          <dl className="mt-2 [overflow-wrap:anywhere]">
            {[['Endpoint URL', url], ['Authorization type', 'Basic'], ['Username', user], ['Password', password]].map(([k, v]) => (
              <div key={k} className="mt-1"><dt className="text-neutral-600">{k}</dt><dd className="select-all font-mono">{v}</dd></div>
            ))}
          </dl>
          <a href="https://www.thumbtack.com/pro/webhooks/create" target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 items-center text-primary-700 underline underline-offset-4">
            Открыть форму Thumbtack
          </a>
        </div>
      )}
      {!ready && <button disabled={busy} onClick={create} className="btn btn-md btn-secondary mt-3">Подключить Thumbtack</button>}
      {ready && !password && (confirming ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span>Старый пароль сразу перестанет работать.</span>
          <button disabled={busy} onClick={create} className="btn btn-sm btn-secondary">Создать</button>
          <button onClick={() => setConfirming(false)} className="btn btn-sm">Отмена</button>
        </div>
      ) : (
        <button onClick={() => setConfirming(true)} className="min-h-11 text-primary-700 underline underline-offset-4">Создать новый пароль</button>
      ))}
      {error && <p role="alert" className="mt-2 text-error">{error}</p>}
    </section>
  );
}
