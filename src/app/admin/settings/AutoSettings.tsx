'use client';

import { useState } from 'react';
import { profileName, type ProfileId, type SavedRules } from '@/lib/admin/rules';
import { call } from '../api';
import { when } from '../leads/format';

export interface JournalLine { at: string; leadId: string; name: string; what: string }

/** Automatic replies for one business, and what they did lately. */
export default function AutoSettings({ profile, saved, ready, working, journal, onSaved }: {
  profile: ProfileId;
  saved: SavedRules;
  ready: boolean;
  /** Thumbtack has sent at least one event, so new leads do arrive. */
  working: boolean;
  journal: JournalLine[];
  onSaved: (saved: SavedRules) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [othersOff, setOthersOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const since = saved.autoSince;
  const name = profileName(profile);

  async function turn(auto: boolean) {
    setBusy(true);
    setError('');
    try {
      onSaved((await call<{ saved: SavedRules }>('/api/admin/settings', 'PATCH', { profile, auto, othersOff })).saved);
      setAsking(false);
      setOthersOff(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="auto-title" className="card mt-4 p-4">
      <h2 id="auto-title" className="font-heading text-lg font-bold">Автоответы: {since ? 'включены' : 'выключены'}</h2>
      {since && <p className="text-sm text-neutral-600">С {when(since)}. Более старые заявки ИИ не трогает.</p>}
      <p className="mt-1 text-sm text-neutral-600">ИИ сам отвечает на новые заявки {name}. Одному клиенту он пишет не больше двух ответов и двух напоминаний: через 2 часа и ещё через сутки, с 8 до 22.</p>
      <p className="mt-1 text-sm text-neutral-600">ИИ остановится и передаст заявку вам, если клиент отказался, договаривается о времени или вопрос не описан в настройках.</p>
      <p className="mt-1 text-sm text-neutral-600">Если вы написали клиенту сами, дальше отвечаете вы, а ИИ только напомнит, когда клиент замолчит. Отключить это можно в самом чате.</p>
      {since ? (
        <button type="button" disabled={busy} onClick={() => turn(false)} className="btn btn-md btn-outline-dark mt-3 w-full disabled:opacity-50">Выключить</button>
      ) : asking ? (
        <div className="mt-3 rounded-xl bg-primary-100 p-3">
          <p className="text-sm font-semibold">Ответы будут уходить клиентам без вашей проверки.</p>
          {!working && <p className="mt-1 text-sm">Thumbtack ещё не прислал сюда ни одной заявки. Пока они не приходят, отвечать будет не на что.</p>}
          <label className="mt-1 flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" checked={othersOff} onChange={(e) => setOthersOff(e.target.checked)} className="size-5 shrink-0" />
            Я выключил автоответы {name} в LeadWinner, чтобы клиент не получил два ответа
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy || !othersOff} onClick={() => turn(true)} className="btn btn-md btn-secondary disabled:opacity-50">Включить автоответы</button>
            <button type="button" disabled={busy} onClick={() => { setAsking(false); setOthersOff(false); }} className="btn btn-md">Отмена</button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={busy || !ready} onClick={() => setAsking(true)} className="btn btn-md btn-outline-dark mt-3 w-full disabled:opacity-50">Включить…</button>
      )}
      {!since && !ready && <p className="mt-2 text-sm text-neutral-600">Сначала заполните и сохраните поле «Как отвечать клиентам».</p>}
      {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}
      {journal.length > 0 && (
        <details className="mt-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-primary-700">Что делал ИИ</summary>
          <ul className="divide-y divide-neutral-200 text-sm [overflow-wrap:anywhere]">
            {journal.map((j) => (
              <li key={`${j.leadId}${j.at}${j.what}`}>
                <a href={`/admin/leads?lead=${encodeURIComponent(j.leadId)}`} className="block min-h-11 py-2">
                  <span className="font-semibold text-primary-700">{j.name}</span> <span className="text-neutral-600">{when(j.at)}</span>
                  <span className="block">{j.what}</span>
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
