'use client';

import { useState } from 'react';
import { leadIds, type Lead } from '@/lib/admin/leads';

/** So many failures in a row mean something is wrong with the access, not with the leads. */
const GIVE_UP = 5;

/** Loads leads that came before the webhook was connected. Thumbtack has no list of them, only one by one. */
export default function Import({ onImport }: { onImport: (id: string) => Promise<Lead> }) {
  const [text, setText] = useState('');
  const [progress, setProgress] = useState('');
  const [loaded, setLoaded] = useState(0);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoaded(0);
    const ids = leadIds(text);
    if (!ids.length) return setError('В тексте нет ссылки на заявку');
    const failed: string[] = [];
    let inRow = 0;
    let reason = '';
    let next = 0;
    while (next < ids.length && inRow < GIVE_UP) {
      setProgress(`Загружаю ${next + 1} из ${ids.length}…`);
      try {
        await onImport(ids[next]);
        inRow = 0;
        setLoaded((n) => n + 1);
      } catch (err) {
        failed.push(ids[next]);
        inRow++;
        reason = (err as Error).message;
      }
      next++;
    }
    setProgress('');
    // What's left stays in the field, ready to try again.
    const left = [...failed, ...ids.slice(next)];
    setText(left.join('\n'));
    if (left.length) setError(`Не загружено: ${left.length}. Их номера остались в поле, можно повторить. Последняя причина: ${reason}`);
  }

  return (
    <details className="card mt-4 p-4 text-sm">
      <summary className="cursor-pointer font-semibold">Загрузить старые заявки</summary>
      <form onSubmit={submit} className="mt-3">
        <label htmlFor="old-leads">Вставьте ссылки на заявки из писем Thumbtack или из адресной строки, можно сразу много. Заявки, где больше двух недель тихо, попадут в «Архив».</label>
        <textarea
          id="old-leads" rows={3} value={text} onChange={(e) => setText(e.target.value)}
          className="mt-2 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base"
        />
        <button disabled={progress !== ''} className="btn btn-sm btn-secondary mt-2">{progress || 'Загрузить'}</button>
      </form>
      {progress && <p className="mt-2">Не закрывайте страницу, пока идёт загрузка.</p>}
      {loaded > 0 && <p role="status" className="mt-2">Загружено: {loaded}</p>}
      {error && <p role="alert" className="mt-2 text-error">{error}</p>}
    </details>
  );
}
