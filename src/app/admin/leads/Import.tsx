'use client';

import { useState } from 'react';
import { leadIds, type Lead } from '@/lib/admin/leads';

const MAX = 20;

/** Loads leads that came before the webhook was connected. Thumbtack has no list of them, only one by one. */
export default function Import({ onImport }: { onImport: (id: string) => Promise<Lead> }) {
  const [text, setText] = useState('');
  const [progress, setProgress] = useState('');
  const [loaded, setLoaded] = useState<string[]>([]);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoaded([]);
    const ids = leadIds(text);
    if (!ids.length) return setError('В тексте нет ссылки на заявку');
    if (ids.length > MAX) return setError(`За один раз можно загрузить не больше ${MAX} заявок`);
    try {
      for (const [i, id] of ids.entries()) {
        setProgress(`Загружаю ${i + 1} из ${ids.length}…`);
        const lead = await onImport(id);
        setLoaded((names) => [...names, lead.name]);
      }
      setText('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProgress('');
    }
  }

  return (
    <details className="card mt-4 p-4 text-sm">
      <summary className="cursor-pointer font-semibold">Загрузить старые заявки</summary>
      <form onSubmit={submit} className="mt-3">
        <label htmlFor="old-leads">Вставьте ссылки на заявки из писем Thumbtack или из адресной строки, можно несколько сразу.</label>
        <textarea
          id="old-leads" rows={3} value={text} onChange={(e) => setText(e.target.value)}
          className="mt-2 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base"
        />
        <button disabled={progress !== ''} className="btn btn-sm btn-secondary mt-2">{progress || 'Загрузить'}</button>
      </form>
      {loaded.length > 0 && <p role="status" className="mt-2">Загружено: {loaded.join(', ')}</p>}
      {error && <p role="alert" className="mt-2 text-error">{error}</p>}
    </details>
  );
}
