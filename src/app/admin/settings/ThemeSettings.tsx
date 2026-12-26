'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { THEMES, type Theme } from '@/lib/admin/theme';
import { call } from '../api';

/** Light, dark, or whatever the phone or computer uses. */
export default function ThemeSettings({ theme }: { theme: Theme }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState('');

  const choose = (next: Theme) => start(async () => {
    setError('');
    try {
      await call('/api/admin/theme', 'PUT', { theme: next });
      start(() => router.refresh());
    } catch (err) {
      setError((err as Error).message);
    }
  });

  return (
    <section aria-labelledby="theme-title" className="card mb-6 p-4">
      <h2 id="theme-title" className="font-heading text-lg font-bold">Оформление</h2>
      <div role="group" aria-labelledby="theme-title" className="mt-2 flex flex-wrap gap-2">
        {THEMES.map((t) => (
          <button
            key={t.id} type="button" aria-pressed={t.id === theme} disabled={busy} onClick={() => choose(t.id)}
            className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${t.id === theme ? 'border-primary-800 bg-primary-800 text-white' : 'border-neutral-300 bg-white text-neutral-600'}`}
          >
            {t.name}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}
    </section>
  );
}
