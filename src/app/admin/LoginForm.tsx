'use client';

import { useState } from 'react';
import { call } from './api';

export default function LoginForm() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = new FormData(e.currentTarget).get('password');
    setBusy(true);
    setError('');
    try {
      await call('/api/admin/login', 'POST', { password });
      window.location.reload();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="mx-auto flex max-w-sm flex-col gap-4 px-5 pt-24">
      <h1 className="font-heading text-2xl font-extrabold text-primary-800">Вход</h1>
      <input type="text" name="username" autoComplete="username" defaultValue="handlyr-admin" hidden readOnly />
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Пароль
        <input
          type="password" name="password" required autoFocus autoComplete="current-password"
          className="min-h-12 rounded-xl border border-neutral-300 bg-white px-4 text-base"
        />
      </label>
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      <button disabled={busy} className="btn btn-md btn-secondary disabled:opacity-60">
        {busy ? 'Проверяю…' : 'Войти'}
      </button>
    </form>
  );
}
