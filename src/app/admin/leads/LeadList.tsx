'use client';

import { useEffect, useMemo, useState } from 'react';
import { lastActivity, tabOf, type Lead, type LeadData, type LeadStatus, type LeadTab } from '@/lib/admin/leads';
import { call } from '../api';
import Connection from './Connection';
import { when } from './format';
import LeadCard from './LeadCard';

type Tab = LeadTab | 'reviews';
const TABS: Record<Tab, { label: string; hint: string }> = {
  reply: { label: 'Ответить', hint: 'Новая заявка, или клиент написал последним.' },
  waiting: { label: 'Ждём клиента', hint: 'Вы ответили, теперь очередь клиента.' },
  booked: { label: 'Назначено', hint: 'Договорились о визите.' },
  done: { label: 'Сделано', hint: 'Работа закончена.' },
  lost: { label: 'Отказ', hint: 'Не договорились.' },
  reviews: { label: 'Отзывы Thumbtack', hint: 'Новые отзывы с момента подключения.' },
};

export default function LeadList({ initial, connected, webhookUser }: {
  initial: LeadData;
  connected: boolean;
  webhookUser: string;
}) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState<Tab>('reply');
  const [query, setQuery] = useState('');
  const [stale, setStale] = useState('');

  // Pick up new leads while the page is open.
  useEffect(() => {
    async function refresh() {
      if (document.hidden) return;
      try {
        const res = await fetch('/api/admin/leads');
        if (!res.ok) throw new Error(res.status === 401 ? 'Вход истёк. Обновите страницу и войдите заново.' : '');
        setData(await res.json());
        setStale('');
      } catch (err) {
        setStale((err as Error).message.startsWith('Вход') ? (err as Error).message : 'Не удаётся обновить список. Он мог устареть.');
      }
    }
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const counts = useMemo(() => {
    const n: Record<Tab, number> = { reply: 0, waiting: 0, booked: 0, done: 0, lost: 0, reviews: data.reviews.length };
    data.leads.forEach((l) => n[tabOf(l)]++);
    return n;
  }, [data]);

  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const shown = data.leads
    .filter((l) => (q
      ? `${l.name} ${l.category} ${l.address}`.toLowerCase().includes(q) || (digits.length > 2 && l.phone.replace(/\D/g, '').includes(digits))
      : tabOf(l) === tab))
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
  const showReviews = !q && tab === 'reviews';

  async function update(id: string, change: { status?: LeadStatus; answered?: true }) {
    const { lead } = await call<{ lead: Lead }>(`/api/admin/leads/${id}`, 'PATCH', change);
    setData((d) => ({ ...d, leads: d.leads.map((l) => (l.id === id ? lead : l)) }));
  }

  async function remove(id: string) {
    await call(`/api/admin/leads/${id}`, 'DELETE');
    setData((d) => ({ ...d, leads: d.leads.filter((l) => l.id !== id), reviews: d.reviews.filter((r) => r.leadId !== id) }));
  }

  // On top until the first event arrives, then out of the way.
  const connection = <Connection connected={connected} user={webhookUser} lastEventAt={data.lastEventAt} />;

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <h1 className="font-heading text-2xl font-extrabold text-primary-800">Лиды Thumbtack</h1>
      {!data.lastEventAt && connection}
      {stale && <p role="alert" className="mt-3 text-sm text-error">{stale}</p>}

      <input
        type="search" value={query} onChange={(e) => setQuery(e.target.value)}
        placeholder="Найти по имени, телефону, услуге" aria-label="Найти по имени, телефону, услуге"
        className="mt-4 min-h-12 w-full rounded-xl border border-neutral-300 bg-white px-4 text-base"
      />
      <nav aria-label="Статусы" className="mt-4 flex flex-wrap gap-2">
        {(Object.keys(TABS) as Tab[]).map((t) => {
          const active = !q && t === tab;
          return (
            <button
              key={t} aria-pressed={active}
              onClick={() => { setTab(t); setQuery(''); }}
              className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${
                active ? 'border-primary-800 bg-primary-800 text-white' : 'border-neutral-300 bg-white text-neutral-600'
              }`}
            >
              {TABS[t].label} {counts[t]}
            </button>
          );
        })}
      </nav>
      <p className="mt-4 text-sm text-neutral-600">{q ? `Найдено: ${shown.length}` : TABS[tab].hint}</p>

      <ul className="mt-3 flex flex-col gap-3">
        {showReviews
          ? data.reviews.map((r) => (
            <li key={r.id} className="card p-4">
              <h2 className="font-heading text-lg font-bold">{r.name || 'Без имени'} · {r.rating} из 5</h2>
              <p className="text-sm text-neutral-600">{when(r.createdAt)}</p>
              {r.text && <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed [overflow-wrap:anywhere]">{r.text}</p>}
            </li>
          ))
          : shown.map((l) => (
            <LeadCard key={l.id} lead={l} statusLabel={q ? TABS[tabOf(l)].label : ''} onUpdate={update} onDelete={remove} />
          ))}
      </ul>
      {(showReviews ? !data.reviews.length : !shown.length) && <p className="py-10 text-center text-neutral-600">Здесь пусто</p>}
      {data.lastEventAt && connection}
    </div>
  );
}
