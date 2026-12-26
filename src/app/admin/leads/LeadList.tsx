'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { lastActivity, tabOf, type Lead, type LeadData, type LeadTab, type TtEnv } from '@/lib/admin/leads';
import { PROFILES, profileOf, type ProfileId } from '@/lib/admin/rules';
import { call } from '../api';
import Account from './Account';
import Chat, { type LeadChange } from './Chat';
import Connection from './Connection';
import { when } from './format';
import Import from './Import';
import LeadCard from './LeadCard';
import { useTranslation } from './translation';

type Tab = LeadTab | 'reviews';
const TABS: Record<Tab, { label: string; hint: string }> = {
  reply: { label: 'Ответить', hint: 'Новая заявка, или клиент написал последним.' },
  waiting: { label: 'Ждём клиента', hint: 'Вы ответили, теперь очередь клиента.' },
  booked: { label: 'Назначено', hint: 'Договорились о визите.' },
  done: { label: 'Сделано', hint: 'Работа закончена.' },
  lost: { label: 'Отказ', hint: 'Не договорились.' },
  archived: { label: 'Архив', hint: 'Старые заявки. Если клиент напишет, чат вернётся в «Ответить».' },
  reviews: { label: 'Отзывы Thumbtack', hint: 'Новые отзывы с момента подключения.' },
};

const PAGE = 50;

export default function LeadList({ env, initial, connected, webhookUser, webhookUrl, hasKeys, authorized, canDraft, canTranslate, ready, result }: {
  env: TtEnv;
  initial: LeadData;
  connected: boolean;
  webhookUser: string;
  webhookUrl: string;
  hasKeys: boolean;
  /** Signed in to the Thumbtack API, so replies can be sent from here. */
  authorized: boolean;
  /** Claude can suggest replies and translate. */
  canDraft: boolean;
  canTranslate: boolean;
  /** Businesses whose reply settings are filled in. */
  ready: Record<ProfileId, boolean>;
  /** How the last Thumbtack sign-in ended. */
  result: string;
}) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState<Tab>('reply');
  const [business, setBusiness] = useState<ProfileId | ''>('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [stale, setStale] = useState('');
  // Shown over the page: the card itself has moved to another tab by then.
  const [notice, setNotice] = useState('');
  // Kept here, so leaving a chat doesn't lose what was typed.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [suggested, setSuggested] = useState<Record<string, { reply: string; russian: string }>>({});
  /** Counts replies per lead, so a suggestion that comes after a reply is dropped. */
  const sent = useRef<Record<string, number>>({});
  const suffix = `?env=${env}`;

  const seen = useRef('');
  const translated = useTranslation() && canTranslate;

  // The open chat is in the address, so the phone's back button closes it.
  const params = useSearchParams();
  const opened = data.leads.find((l) => l.id === params.get('lead'));
  const isOpen = Boolean(opened);
  const listScroll = useRef<number | null>(null);
  const hrefOf = (id: string) => `/admin/leads?${env === 'staging' ? 'env=staging&' : ''}lead=${encodeURIComponent(id)}`;

  function openChat(id: string) {
    listScroll.current = window.scrollY;
    setNotice('');
    window.history.pushState(null, '', hrefOf(id));
  }

  function closeChat() {
    // Without a remembered place the chat was opened by a link, and there is no list to go back to.
    if (listScroll.current !== null) window.history.back();
    else window.history.replaceState(null, '', env === 'staging' ? '/admin/leads?env=staging' : '/admin/leads');
  }

  useLayoutEffect(() => {
    if (isOpen || listScroll.current === null) return;
    window.scrollTo({ top: listScroll.current, behavior: 'instant' });
    listScroll.current = null;
  }, [isOpen]);

  // Pick up new leads while the page is open.
  useEffect(() => {
    async function refresh() {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/admin/leads?env=${env}&seen=${seen.current}`);
        if (!res.ok) throw new Error(res.status === 401 ? 'Вход истёк. Обновите страницу и войдите заново.' : '');
        const { tag, data: fresh } = await res.json();
        seen.current = tag;
        if (fresh) setData(fresh);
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
  }, [env]);

  const leads = useMemo(() => (business ? data.leads.filter((l) => profileOf(l) === business) : data.leads), [data, business]);
  const businesses = PROFILES.filter((p) => data.leads.some((l) => profileOf(l) === p.id));

  const counts = useMemo(() => {
    const n: Record<Tab, number> = { reply: 0, waiting: 0, booked: 0, done: 0, lost: 0, archived: 0, reviews: data.reviews.length };
    leads.forEach((l) => n[tabOf(l)]++);
    return n;
  }, [data.reviews.length, leads]);

  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const shown = leads
    .filter((l) => (q
      ? `${l.name} ${l.category} ${l.address}`.toLowerCase().includes(q) || (digits.length > 2 && l.phone.replace(/\D/g, '').includes(digits))
      : tabOf(l) === tab))
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
  const showReviews = !q && tab === 'reviews';

  const replace = useCallback((lead: Lead) => setData((d) => ({ ...d, leads: d.leads.map((l) => (l.id === lead.id ? lead : l)) })), []);

  async function update(id: string, change: LeadChange) {
    setNotice('');
    const { lead, problem } = await call<{ lead: Lead; problem?: string }>(`/api/admin/leads/${id}${suffix}`, 'PATCH', change);
    replace(lead);
    if (problem) setNotice(`${lead.name}: в админке статус сохранён, в Thumbtack нет. ${problem}`);
    return lead;
  }

  const translate = useCallback(async (id: string) => {
    const { lead } = await call<{ lead: Lead }>(`/api/admin/leads/${id}/translate?env=${env}`, 'POST');
    replace(lead);
    return lead;
  }, [env, replace]);

  async function importLead(id: string) {
    // Already here in full, for example when a long list is pasted again.
    const known = data.leads.find((l) => l.id === id && l.category);
    if (known) return known;
    let res: Response;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(`/api/admin/leads${suffix}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
      });
      if (res.status !== 429 || attempt === 5) break;
      await new Promise((done) => setTimeout(done, 20_000));
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Сайт не ответил');
    const lead: Lead = body.lead;
    setData((d) => ({ ...d, leads: [lead, ...d.leads.filter((l) => l.id !== lead.id)] }));
    return lead;
  }

  async function loadHistory(id: string) {
    const res = await fetch(`/api/admin/leads/${id}/messages${suffix}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Переписка могла загрузиться не вся. ${body.error || ''}`);
    replace(body.lead);
    return body.lead as Lead;
  }

  /** Without a wish it only fills an empty field; with one it rewrites the text. */
  async function suggest(id: string, wish = '', current = '') {
    const before = sent.current[id];
    const draft = await call<{ reply: string; russian: string }>(`/api/admin/leads/${id}/draft${suffix}`, 'POST', { wish, current });
    if (sent.current[id] !== before) return;
    setSuggested((s) => ({ ...s, [id]: draft }));
    setDrafts((d) => ({ ...d, [id]: d[id]?.trim() && d[id] !== current ? d[id] : draft.reply }));
  }

  async function send(id: string, text: string) {
    const { lead } = await call<{ lead: Lead }>(`/api/admin/leads/${id}/messages${suffix}`, 'POST', { text });
    sent.current[id] = (sent.current[id] ?? 0) + 1;
    setDrafts((d) => ({ ...d, [id]: '' }));
    replace(lead);
  }

  async function remove(id: string) {
    await call(`/api/admin/leads/${id}${suffix}`, 'DELETE');
    closeChat();
    setData((d) => ({ ...d, leads: d.leads.filter((l) => l.id !== id), reviews: d.reviews.filter((r) => r.leadId !== id) }));
  }

  // On top until the first event arrives, then out of the way.
  // With API keys, webhooks are made from the account section instead.
  const connection = (connected || !hasKeys) && (
    <Connection connected={connected} url={webhookUrl} user={webhookUser} lastEventAt={data.lastEventAt} endpoint={`/api/admin/thumbtack${suffix}`} />
  );

  const account = hasKeys || result !== '';

  return (
    <>
    {opened && (
      <Chat
        key={opened.id} lead={opened} statusLabel={TABS[tabOf(opened)].label} onBack={closeChat} onUpdate={update} onDelete={remove}
        onTranslate={canTranslate ? translate : undefined}
        api={authorized ? {
          draft: drafts[opened.id] ?? '', onDraft: (text) => setDrafts((d) => ({ ...d, [opened.id]: text })), onLoad: loadHistory, onSend: send,
          suggested: suggested[opened.id], onSuggest: canDraft ? suggest : undefined, ready,
        } : undefined}
      />
    )}
    {/* Hidden, not removed: a running import and the search stay as they were. */}
    <div hidden={isOpen} className="mx-auto max-w-2xl px-4 py-6">
      <h1 className="font-heading text-2xl font-extrabold text-primary-800">Лиды Thumbtack</h1>
      {env === 'staging' && (
        <p className="mt-3 rounded-xl bg-primary-100 p-3 text-sm">
          Тестовая среда. Настоящие клиенты здесь не появляются. <a href="/admin/leads" className="text-primary-700 underline underline-offset-4">К настоящим лидам</a>
        </p>
      )}
      {account && !authorized && <Account env={env} authorized={false} result={result} />}
      {!data.lastEventAt && connection}
      {stale && <p role="alert" className="mt-3 text-sm text-error">{stale}</p>}

      <input
        type="search" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }}
        placeholder="Найти по имени, телефону, услуге" aria-label="Найти по имени, телефону, услуге"
        className="mt-4 min-h-12 w-full rounded-xl border border-neutral-300 bg-white px-4 text-base"
      />
      {businesses.length > 1 && (
        <div role="group" aria-label="Бизнес" className="mt-3 flex flex-wrap gap-x-5">
          {[{ id: '' as const, name: 'Все' }, ...businesses].map((b) => (
            <button
              key={b.id} aria-pressed={business === b.id} onClick={() => { setBusiness(b.id); setLimit(PAGE); }}
              className={`min-h-11 border-b-2 text-sm font-semibold ${business === b.id ? 'border-primary-800 text-primary-800' : 'border-transparent text-neutral-600'}`}
            >
              {b.name}
            </button>
          ))}
        </div>
      )}
      <nav aria-label="Статусы" className="mt-4 flex flex-wrap gap-2">
        {(Object.keys(TABS) as Tab[]).map((t) => {
          const active = !q && t === tab;
          return (
            <button
              key={t} aria-pressed={active}
              onClick={() => { setTab(t); setQuery(''); setLimit(PAGE); }}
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
          : shown.slice(0, limit).map((l) => (
            <LeadCard
              key={l.id} lead={l} statusLabel={q ? TABS[tabOf(l)].label : ''} translated={translated}
              href={hrefOf(l.id)} onOpen={() => openChat(l.id)}
            />
          ))}
      </ul>
      {!showReviews && shown.length > limit && (
        <button onClick={() => setLimit(limit + PAGE)} className="btn btn-md btn-outline-dark mt-3 w-full">Показать ещё</button>
      )}
      {(showReviews ? !data.reviews.length : !shown.length) && <p className="py-10 text-center text-neutral-600">Здесь пусто</p>}
      {data.lastEventAt && connection}
      {authorized && <Import onImport={importLead} />}
      {authorized && <Account env={env} authorized result={result} />}
    </div>
      {notice && (
        <div role="alert" className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-xl items-center gap-3 rounded-xl bg-primary-800 p-4 text-sm text-white">
          <p className="flex-1">{notice}</p>
          <button onClick={() => setNotice('')} className="min-h-11 px-2 font-semibold underline underline-offset-4">Закрыть</button>
        </div>
      )}
    </>
  );
}
