'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isBookable, lastActivity, newest, tabOf, unreadChats, unreadCount, type Lead, type LeadData, type LeadTab, type TtEnv } from '@/lib/admin/leads';
import { PROFILES, profileOf, type ProfileId } from '@/lib/admin/rules';
import type { Booked } from '@/lib/admin/booking';
import type { BookingForm, Said } from '@/lib/admin/bookingForm';
import { findInLead } from '@/lib/admin/search';
import { call } from '../api';
import { closeNotices, showUnread } from '../push';
import Icon from '../Icon';
import Sheet from '../Sheet';
import Account from './Account';
import Chat, { type LeadChange, type Outgoing, type Suggestion } from './Chat';
import Connection from './Connection';
import { when } from './format';
import type { Idea } from './Ideas';
import Import from './Import';
import LeadCard from './LeadCard';
import { useTranslation } from './translation';

type Tab = LeadTab | 'all' | 'unread' | 'reviews';
const TABS: Record<Tab, { label: string; hint: string }> = {
  all: { label: 'Все чаты', hint: 'Здесь будут все чаты, кроме архива.' },
  unread: { label: 'Непрочитанные', hint: 'Всё прочитано.' },
  reply: { label: 'Ответить', hint: 'Новая заявка, или клиент написал последним.' },
  waiting: { label: 'Ждём клиента', hint: 'Вы ответили, теперь очередь клиента.' },
  booked: { label: 'Назначено', hint: 'Договорились о визите.' },
  done: { label: 'Сделано', hint: 'Работа закончена.' },
  lost: { label: 'Отказ', hint: 'Не договорились.' },
  archived: { label: 'Архив', hint: 'Старые заявки. Если клиент напишет, чат вернётся в «Ответить».' },
  reviews: { label: 'Отзывы Thumbtack', hint: 'Новые отзывы с момента подключения.' },
};

const PAGE = 50;
/** How long a reply can be taken back. */
const TAKE_BACK_MS = 3000;
/** Statuses worth naming where chats of all kinds are together. */
const NAMED: LeadTab[] = ['booked', 'done', 'lost'];

export default function LeadList({ env, initial, connected, webhookUser, webhookUrl, hasKeys, authorized, canDraft, canTranslate, ready, jobber, jobberEnded, result }: {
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
  /** Visits can be scheduled in Jobber. */
  jobber: boolean;
  /** Jobber took the access back. */
  jobberEnded: boolean;
  /** How the last Thumbtack sign-in ended. */
  result: string;
}) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState<Tab>('all');
  const [business, setBusiness] = useState<ProfileId | ''>('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [stale, setStale] = useState('');
  // Shown over the page: the card itself has moved to another tab by then.
  const [notice, setNotice] = useState('');
  // Kept here, so leaving a chat doesn't lose what was typed.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [suggested, setSuggested] = useState<Record<string, Suggestion | undefined>>({});
  const [ideas, setIdeas] = useState<Record<string, { to: string; list: Idea[] }>>({});
  /** The same texts as `drafts`, for when a suggestion arrives. */
  const field = useRef<Record<string, string>>({});
  /** Counts replies per lead, so a suggestion that comes after a reply is dropped. */
  const sent = useRef<Record<string, number>>({});
  /** Replies on their way, per lead. */
  const [outgoing, setOutgoing] = useState<Record<string, Outgoing | undefined>>({});
  /** Ends the wait of each: sends now, or not at all. */
  const waiting = useRef(new Map<string, (go: boolean) => void>());
  const suffix = `?env=${env}`;

  const seen = useRef('');
  const translated = useTranslation() && canTranslate;

  // The open chat is in the address, so the phone's back button closes it.
  const params = useSearchParams();
  const opened = data.leads.find((l) => l.id === params.get('lead'));
  const isOpen = Boolean(opened);
  const [connecting, setConnecting] = useState(false);
  /** Whether "back" returns to the list, or the chat was opened by a link. */
  const pushed = useRef(false);
  /** Just marked as unread by hand: closing the chat takes a moment, and it must not count as read again. */
  const leaveUnread = useRef('');
  const hrefOf = (id: string) => `/admin/leads?${env === 'staging' ? 'env=staging&' : ''}lead=${encodeURIComponent(id)}`;

  function openChat(id: string) {
    setNotice('');
    leaveUnread.current = '';
    // On a computer chats are switched side by side: "back" should still leave them in one step.
    if (isOpen) return window.history.replaceState(null, '', hrefOf(id));
    pushed.current = true;
    window.history.pushState(null, '', hrefOf(id));
  }

  function closeChat() {
    if (pushed.current) window.history.back();
    else window.history.replaceState(null, '', env === 'staging' ? '/admin/leads?env=staging' : '/admin/leads');
    pushed.current = false;
  }

  // A tapped notification opens its chat without losing what was typed.
  const show = useRef(openChat);
  useEffect(() => { show.current = openChat; });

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
    function told(e: MessageEvent) {
      const url = typeof e.data?.open === 'string' ? new URL(e.data.open, location.origin) : null;
      const id = url?.searchParams.get('lead');
      if (id && env === 'production') show.current(id);
      else if (url) location.assign(url);
      refresh();
    }
    const worker = navigator.serviceWorker;
    worker?.addEventListener('message', told);
    return () => {
      worker?.removeEventListener('message', told);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [env]);

  const leads = useMemo(() => (business ? data.leads.filter((l) => profileOf(l) === business) : data.leads), [data, business]);
  const businesses = PROFILES.filter((p) => data.leads.some((l) => profileOf(l) === p.id));

  const counts = useMemo(() => {
    const n: Record<Tab, number> = { all: 0, unread: unreadChats(leads), reply: 0, waiting: 0, booked: 0, done: 0, lost: 0, archived: 0, reviews: data.reviews.length };
    leads.forEach((l) => n[tabOf(l)]++);
    return n;
  }, [data.reviews.length, leads]);

  // What the AI answered may be unread and yet wait for the customer.
  const news = useMemo(() => new Set<Tab>(leads.filter((l) => unreadCount(l) > 0).map(tabOf)), [leads]);

  const q = query.trim().toLowerCase();
  const found = useMemo(() => new Map(leads.flatMap((l) => {
    const match = findInLead(l, q);
    return match ? [[l.id, match] as const] : [];
  })), [leads, q]);
  const shown = leads
    .filter((l) => (q ? found.has(l.id)
      : tab === 'all' ? tabOf(l) !== 'archived'
        // The open one stays, though opening it made it read.
        : tab === 'unread' ? unreadCount(l) > 0 || l.id === opened?.id
          : tabOf(l) === tab))
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
  const mixed = tab === 'all' || tab === 'unread';
  const showReviews = !q && tab === 'reviews';

  const replace = useCallback((lead: Lead) => setData((d) => ({ ...d, leads: d.leads.map((l) => (l.id === lead.id ? lead : l)) })), []);

  async function update(id: string, change: LeadChange) {
    setNotice('');
    const { lead, problem } = await call<{ lead: Lead; problem?: string }>(`/api/admin/leads/${id}${suffix}`, 'PATCH', change);
    replace(lead);
    if (problem) setNotice(`${lead.name}: в админке статус сохранён, в Thumbtack нет. ${problem}`);
    return lead;
  }

  // The open chat is read as soon as the owner can see it.
  const readId = opened && unreadCount(opened) > 0 ? opened.id : '';
  const readUpTo = readId ? newest(opened!) : '';
  useEffect(() => {
    if (!readId) return;
    function read() {
      if (document.hidden || leaveUnread.current === readId) return;
      closeNotices(readId);
      // Without a connection it stays unread until the chat is opened again.
      call<{ lead: Lead }>(`/api/admin/leads/${readId}?env=${env}`, 'PATCH', { read: readUpTo }).then(({ lead }) => replace(lead), () => {});
    }
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [env, readId, readUpTo, replace]);

  const unread = unreadChats(data.leads);
  useEffect(() => { if (env === 'production') showUnread(unread); }, [env, unread]);

  async function markUnread(id: string) {
    leaveUnread.current = id;
    try {
      await update(id, { unread: true });
      closeChat();
    } catch (err) {
      leaveUnread.current = '';
      throw err;
    }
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

  function setDraft(id: string, text: string) {
    field.current[id] = text;
    setDrafts((d) => ({ ...d, [id]: text }));
  }

  /** Writes the owner's wish as a reply, or rewrites the text in the field by it. */
  async function suggest(id: string, wish = '', current = '') {
    const before = sent.current[id];
    const draft = await call<Suggestion>(`/api/admin/leads/${id}/draft${suffix}`, 'POST', { wish, current });
    if (sent.current[id] !== before) return;
    // What the owner typed in the meantime stays.
    const typed = field.current[id];
    if (typed?.trim() && typed !== current) return;
    setSuggested((s) => ({ ...s, [id]: draft }));
    setDraft(id, draft.reply);
  }

  async function findIdeas(id: string, to: string, seen: string[]) {
    const { ideas: list } = await call<{ ideas: Idea[] }>(`/api/admin/leads/${id}/draft${suffix}`, 'POST', { ideas: true, seen });
    setIdeas((all) => ({ ...all, [id]: { to, list } }));
  }

  function pick(id: string, idea: Idea) {
    setSuggested((s) => ({ ...s, [id]: idea }));
    setDraft(id, idea.reply);
  }

  const openedId = useRef('');
  useEffect(() => { openedId.current = opened?.id ?? ''; });

  /** Waits a moment first, so the owner can take the reply back. False when they did. */
  async function send(id: string, text: string): Promise<boolean> {
    if (waiting.current.has(id)) return false;
    // A suggestion still being written must not replace what is being sent.
    sent.current[id] = (sent.current[id] ?? 0) + 1;
    setOutgoing((o) => ({ ...o, [id]: 'waiting' }));
    try {
      const go = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(true), TAKE_BACK_MS);
        waiting.current.set(id, (now) => { clearTimeout(timer); resolve(now); });
      });
      if (!go) return false;
      setOutgoing((o) => ({ ...o, [id]: 'sending' }));
      const { lead } = await call<{ lead: Lead }>(`/api/admin/leads/${id}/messages${suffix}`, 'POST', { text }, true);
      setDraft(id, '');
      setSuggested((s) => ({ ...s, [id]: undefined }));
      replace(lead);
      return true;
    } catch (err) {
      // The chat shows it itself, unless the owner has left it in the meantime.
      if (openedId.current !== id) setNotice(`${data.leads.find((l) => l.id === id)?.name ?? 'Клиент'}, ответ не отправился как обычно. ${(err as Error).message}`);
      throw err;
    } finally {
      waiting.current.delete(id);
      setOutgoing((o) => ({ ...o, [id]: undefined }));
    }
  }

  // A phone stops the page when it is put away, so what is waiting leaves at once.
  useEffect(() => {
    const all = waiting.current;
    const leave = () => { if (document.hidden) all.forEach((end) => end(true)); };
    const close = () => all.forEach((end) => end(true));
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', close);
    return () => {
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('pagehide', close);
    };
  }, []);

  const keepRule = async (profile: ProfileId, rule: string) => { await call('/api/admin/settings', 'POST', { profile, rule }); };

  /** Pressing again is always safe: the site checks first what was already done. */
  async function book(id: string, form: BookingForm, seen: string, read: string, said?: Said): Promise<Booked> {
    setNotice('');
    const res = await fetch(`/api/admin/leads/${id}/booking`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ form, seen, read, said }),
    }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok || !body) throw new Error(body?.error || 'Сайт не ответил. Нажмите кнопку ещё раз, проверю, что уже создано.');
    const { lead, problem } = body as Booked;
    replace(lead);
    // The form closes by itself then.
    if (lead.booking?.visitId && !isBookable(lead) && problem) setNotice(`${lead.name}: визит записан в Jobber. ${problem}`);
    return body;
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

  // Until everything works it's in sight, then it moves behind the button.
  const setUp = authorized && data.lastEventAt !== '' && (result === '' || result === 'ok');
  const setup = (
    <>
      {(hasKeys || result !== '') && <Account env={env} authorized={authorized} result={result} />}
      {connection}
    </>
  );

  return (
    <div className="flex h-full bg-white">
      {/* Under an open chat on a phone. Not removed: its place and the search stay as they were. */}
      <section aria-label="Список чатов" className={`flex min-w-0 flex-1 flex-col lg:w-96 lg:flex-none lg:border-r lg:border-neutral-200 ${isOpen ? 'max-lg:invisible' : ''}`}>
        <div className="shrink-0 border-b border-neutral-200 px-4 pb-2 pt-3">
          <div className="flex items-center justify-between gap-3">
            <h1 className="font-heading text-[28px] font-extrabold leading-tight text-primary-900">Чаты</h1>
            <button onClick={() => setConnecting(true)} aria-label="Подключение Thumbtack и старые заявки" className="-mr-2 flex size-11 items-center justify-center rounded-full text-primary-700 hover:bg-neutral-100"><Icon name="more" /></button>
          </div>
          <div className="relative mt-1 text-neutral-600">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center"><Icon name="search" size={18} /></span>
            <input
              type="search" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }}
              placeholder="Имя, телефон или слова из чата" aria-label="Найти по имени, телефону, услуге или переписке"
              className="min-h-11 w-full rounded-full bg-neutral-100 pl-10 pr-4 text-base text-text-dark placeholder:text-neutral-600"
            />
          </div>
          {businesses.length > 1 && (
            <div role="group" aria-label="Бизнес" className="mt-1 flex gap-5 overflow-x-auto [scrollbar-width:none]">
              {[{ id: '' as const, name: 'Все' }, ...businesses].map((b) => (
                <button
                  key={b.id} aria-pressed={business === b.id} onClick={() => { setBusiness(b.id); setLimit(PAGE); }}
                  className={`min-h-11 shrink-0 text-sm font-semibold ${business === b.id ? 'text-primary-700 underline decoration-2 underline-offset-8' : 'text-neutral-600'}`}
                >
                  {b.name}
                </button>
              ))}
            </div>
          )}
          <nav aria-label="Статусы" className={`-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] ${businesses.length > 1 ? '' : 'mt-2'}`}>
            {(Object.keys(TABS) as Tab[]).map((t) => {
              const active = !q && t === tab;
              return (
                <button
                  key={t} aria-pressed={active}
                  onClick={(e) => {
                    setTab(t); setQuery(''); setLimit(PAGE);
                    e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
                  }}
                  className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ${active ? 'bg-primary-800 text-white' : 'text-neutral-600 hover:bg-neutral-100'}`}
                >
                  {TABS[t].label}{counts[t] > 0 && <span className={active ? 'text-primary-200' : t === 'reply' || t === 'unread' ? 'text-accent-700' : ''}> {counts[t]}</span>}
                  {t !== 'reply' && news.has(t) && <span role="img" aria-label="Есть непрочитанные" className="unread ml-1.5 inline-block size-2 rounded-full align-middle" />}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {env === 'staging' && (
            <p className="m-2 rounded-xl bg-primary-100 p-3 text-sm">
              Тестовая среда. Настоящие клиенты здесь не появляются. <a href="/admin/leads" className="text-primary-700 underline underline-offset-4">К настоящим чатам</a>
            </p>
          )}
          {!setUp && <div className="px-2 pb-3">{setup}</div>}
          {stale && <p role="alert" className="p-2 text-sm text-error">{stale}</p>}
          {q && <p role="status" className="px-3 py-1 text-sm text-neutral-600">Найдено: {shown.length}</p>}
          <ul>
            {showReviews
              ? data.reviews.map((r) => (
                <li key={r.id} className="border-b border-neutral-200 px-3 py-3">
                  <h2 className="font-semibold">{r.name || 'Без имени'} · {r.rating} из 5</h2>
                  <p className="text-xs text-neutral-600">{when(r.createdAt)}</p>
                  {r.text && <p className="mt-1 whitespace-pre-line text-[15px] leading-relaxed [overflow-wrap:anywhere]">{r.text}</p>}
                </li>
              ))
              : shown.slice(0, limit).map((l) => (
                <LeadCard
                  key={l.id} lead={l} statusLabel={q || (mixed && NAMED.includes(tabOf(l))) ? TABS[tabOf(l)].label : ''} badge={Boolean(q) || mixed} found={found.get(l.id)?.snippet} translated={translated} selected={l.id === opened?.id}
                  showBusiness={businesses.length > 1 && !business} href={hrefOf(l.id)} onOpen={() => openChat(l.id)}
                />
              ))}
          </ul>
          {!showReviews && shown.length > limit && (
            <button onClick={() => setLimit(limit + PAGE)} className="min-h-12 w-full rounded-2xl font-semibold text-primary-700 hover:bg-neutral-100">Показать ещё</button>
          )}
          {(showReviews ? !data.reviews.length : !shown.length) && (
            <p className="mx-auto max-w-64 py-14 text-center text-neutral-600">{q ? 'Никого не нашлось' : <><b className="block text-text-dark">Здесь пусто</b>{TABS[tab].hint}</>}</p>
          )}
        </div>
      </section>

      {opened ? (
        <Chat
          key={opened.id} lead={opened} onBook={jobber ? book : undefined} jobberEnded={jobberEnded} statusLabel={TABS[tabOf(opened)].label} onBack={closeChat} onUpdate={update} onUnread={markUnread} onDelete={remove}
          photoUrl={(id, message, n, big) => `/api/admin/leads/${id}/photo?${new URLSearchParams({ env, m: message, n: String(n), ...(big && { big: '1' }) })}`}
          onTranslate={canTranslate ? translate : undefined}
          api={authorized ? {
            draft: drafts[opened.id] ?? '', onDraft: (text) => setDraft(opened.id, text), onLoad: loadHistory, onSend: send,
            outgoing: outgoing[opened.id], onTakeBack: (id) => waiting.current.get(id)?.(false), onRule: keepRule,
            suggested: suggested[opened.id], onSuggest: canDraft ? suggest : undefined, ready,
            ideas: ideas[opened.id], onIdeas: findIdeas, onPick: pick,
          } : undefined}
        />
      ) : (
        <div className="chat-wall hidden flex-1 items-center justify-center lg:flex">
          <p className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-neutral-600">Выберите чат слева</p>
        </div>
      )}

      <Sheet open={connecting} title="Thumbtack" onClose={() => setConnecting(false)}>
        {setUp && setup}
        {authorized && <Import onImport={importLead} />}
        {!setUp && !authorized && <p className="py-4 text-sm">Подключение Thumbtack сейчас показано над списком чатов.</p>}
      </Sheet>

      {notice && (
        <div role="alert" className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-xl items-center gap-3 rounded-2xl bg-primary-900 p-4 text-sm text-white shadow-lg">
          <p className="flex-1">{notice}</p>
          <button onClick={() => setNotice('')} className="min-h-11 px-2 font-semibold underline underline-offset-4">Закрыть</button>
        </div>
      )}
    </div>
  );
}
