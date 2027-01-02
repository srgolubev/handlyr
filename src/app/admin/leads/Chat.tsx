'use client';

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatPhone, normalizePhone } from '@/lib/admin/contacts';
import { autoEntryText, confirmationProblem, isAutoSent, isBookable, knownUntil, needsReply, untranslated, type Lead, type LeadStatus } from '@/lib/admin/leads';
import { PROFILES, profileName, profileOf, rulesFor, type ProfileId } from '@/lib/admin/rules';
import { nyDate } from '@/lib/admin/slots';
import { visitTimes } from '@/lib/admin/visitTimes';
import Icon from '../Icon';
import Sheet from '../Sheet';
import Avatar from './Avatar';
import BookingSheet, { type OnBook } from './BookingSheet';
import Files from './Files';
import { clock, dayLabel, when } from './format';
import Ideas, { type Idea } from './Ideas';
import Mic from './Mic';
import { remembered } from './remembered';
import { setTranslation, useTranslation } from './translation';

const ACTIONS: Record<LeadStatus, { label: string; to: LeadStatus }[]> = {
  open: [{ label: 'Назначено', to: 'booked' }, { label: 'Отказ', to: 'lost' }],
  booked: [{ label: 'Сделано', to: 'done' }, { label: 'Вернуть в работу', to: 'open' }, { label: 'Отказ', to: 'lost' }],
  done: [{ label: 'Вернуть в работу', to: 'open' }],
  lost: [{ label: 'Вернуть в работу', to: 'open' }],
  archived: [{ label: 'Вернуть в работу', to: 'open' }],
};

const today = () => nyDate(Date.now());

const ROUND = 'flex size-11 shrink-0 items-center justify-center rounded-full';
const CHIP = 'inline-flex min-h-11 items-center gap-1.5 rounded-full bg-primary-100 px-4 text-sm font-semibold text-primary-700 disabled:opacity-50';
const ITEM = 'flex min-h-12 w-full items-center justify-between gap-3 text-left font-medium disabled:opacity-50';
const OURS = 'self-end rounded-br-md bg-primary-700 text-white';
const THEIRS = 'self-start rounded-bl-md bg-white';
const BUBBLE = 'max-w-[85%] rounded-[20px] px-3.5 py-2 lg:max-w-[70%]';
const WHEN = 'flex items-center gap-1.5 font-semibold text-primary-800';
const SERVICE = 'mx-auto max-w-[90%] rounded-2xl bg-white/85 px-3.5 py-1.5 text-center text-[13px] text-neutral-600';

/** Whether reply ideas come by themselves. */
const { useValue: useIdeas, set: setIdeas } = remembered('handlyr-ideas');

export interface Suggestion {
  reply: string;
  russian: string;
  /** What the owner should check in it. */
  warning?: string;
  /** Jobber is connected but didn't answer. */
  noSchedule?: boolean;
}

/** A reply on its way: the owner can still take it back while it waits. */
export type Outgoing = 'waiting' | 'sending';

export type LeadChange = { status?: LeadStatus; lostBy?: Lead['lostBy']; answered?: true; resend?: true; rules?: ProfileId; stopAuto?: true; read?: string; unread?: true };

function Text({ text, ru, light = false }: { text: string; ru?: string; light?: boolean }) {
  return (
    <>
      <p lang="en" className="whitespace-pre-line">{text}</p>
      {ru && ru !== text && <p className={`mt-1.5 whitespace-pre-line border-t pt-1.5 ${light ? 'border-white/25 text-primary-100' : 'border-neutral-200 text-neutral-600'}`}>{ru}</p>}
    </>
  );
}

export default function Chat({ lead: l, statusLabel, onBack, onUpdate, onUnread, onDelete, photoUrl, onTranslate, api, onBook, jobberEnded }: {
  lead: Lead;
  statusLabel: string;
  onBack: () => void;
  onUpdate: (id: string, change: LeadChange) => Promise<Lead>;
  /** Leaves the chat and puts it back among the unread ones. */
  onUnread: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  /** Photo `n` of a message, or of the request itself when `message` is empty. */
  photoUrl: (id: string, message: string, n: number, big?: boolean) => string;
  /** Present when Claude can translate. */
  onTranslate?: (id: string) => Promise<Lead>;
  /** Present when replies can go through the Thumbtack API. */
  api?: {
    draft: string;
    onDraft: (text: string) => void;
    onLoad: (id: string) => Promise<Lead>;
    /** Sends after a short wait. False when the owner took the reply back. */
    onSend: (id: string, text: string) => Promise<boolean>;
    outgoing?: Outgoing;
    onTakeBack: (id: string) => void;
    /** Keeps a wish as a rule of the business. */
    onRule: (profile: ProfileId, rule: string) => Promise<void>;
    suggested?: Suggestion;
    onSuggest?: (id: string, wish?: string, current?: string) => Promise<void>;
    /** Replies to choose from, and what they answer. */
    ideas?: { to: string; list: Idea[] };
    onIdeas: (id: string, to: string, seen: string[]) => Promise<void>;
    onPick: (id: string, idea: Idea) => void;
    /** Businesses whose reply settings are filled in. */
    ready: Record<ProfileId, boolean>;
  };
  /** Present when Jobber is connected and these are real customers. */
  onBook?: OnBook;
  /** Jobber took the access back, so nothing can be booked until a new sign-in. */
  jobberEnded: boolean;
}) {
  const [sheet, setSheet] = useState<'' | 'menu' | 'delete' | 'refuse'>('');
  const [booking, setBooking] = useState(false);
  const [wishing, setWishing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [thinking, setThinking] = useState(false);
  const [wish, setWish] = useState('');
  const [keep, setKeep] = useState(false);
  const [kept, setKept] = useState('');
  /** What the AI is writing ideas for. */
  const [ideating, setIdeating] = useState('');
  /** The chat was read from Thumbtack, so the last message is known. */
  const [loaded, setLoaded] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const askedFor = useRef('');
  const [untranslatable, setUntranslatable] = useState('');
  /** Where the new messages began when the chat was opened. Stays there while it's being read. */
  const [firstNew] = useState(() => {
    const known = knownUntil(l);
    const i = l.messages.findIndex((m) => m.from === 'customer' && m.sentAt > known);
    return i > 0 ? l.messages[i].id : '';
  });
  const translating = useRef(false);
  const opened = useRef(false);
  const screen = useRef<HTMLDivElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  /** The owner is at the newest message, so stay there. */
  const atEnd = useRef(true);
  const lastTop = useRef(0);
  const translate = useTranslation() && Boolean(onTranslate);
  const profile = rulesFor(l);
  const left = untranslated(l);
  const aiReady = Boolean(api?.onSuggest && profile && api.ready[profile]);
  const ideasOn = useIdeas();
  /** Ideas are for one moment of the chat: a new message, other rules or a new day make them old. They say "tomorrow". */
  const moment = `${profile}:${l.messages.at(-1)?.id ?? ''}:${today()}`;
  const ideas = api?.ideas?.to === moment ? api.ideas.list : [];
  const isIdea = ideas.some((idea) => idea.reply === api?.draft);
  const showIdeas = aiReady && ideasOn && !wishing && (ideas.length > 0 || ideating === moment) && (choosing || !api?.draft.trim());

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Apart from run(): the owner can type and send while Claude is writing.
  async function suggest(request = '') {
    if (!api?.onSuggest || thinking) return;
    setThinking(true);
    setError('');
    setKept('');
    try {
      await api.onSuggest(l.id, request, api.draft);
      if (keep && request.trim() && profile) {
        // The reply is already there, so only the rule is to be repeated.
        await api.onRule(profile, request).catch((err) => { throw new Error(`Ответ готов, но правило не сохранилось. ${(err as Error).message}`); });
        setKept(profileName(profile));
      }
      setKeep(false);
      setWish('');
      setWishing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setThinking(false);
    }
  }

  async function think() {
    if (!api || ideating === moment) return;
    askedFor.current = moment;
    setIdeating(moment);
    setError('');
    try {
      await api.onIdeas(l.id, moment, ideas.map((idea) => idea.reply));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setIdeating((now) => (now === moment ? '' : now));
    }
  }

  function pick(idea: Idea) {
    setChoosing(false);
    api?.onPick(l.id, idea);
  }

  function showMore() {
    setIdeas(true);
    if (ideas.length) setChoosing(true);
    else think();
  }

  async function open() {
    if (!api) return;
    await run(async () => {
      await api.onLoad(l.id);
      setLoaded(true);
    });
  }

  // Once for every customer's message, unless the AI is about to answer by itself.
  const wantsIdeas = loaded && ideasOn && aiReady && !api?.draft.trim() && !ideas.length && needsReply(l) && !(l.auto && !l.auto.stopped && !l.auto.remindOnly);
  useEffect(() => {
    if (wantsIdeas && askedFor.current !== moment) think();
  });

  // History, translations and a growing reply field all move the messages.
  // A request without messages is read from the top.
  const hasMessages = l.messages.length > 0;
  const stay = useCallback(() => {
    const box = feed.current;
    if (box && hasMessages && atEnd.current) box.scrollTop = box.scrollHeight;
  }, [hasMessages]);
  useLayoutEffect(stay);
  useEffect(() => {
    const box = feed.current;
    if (!box?.firstElementChild) return;
    const watch = new ResizeObserver(stay);
    watch.observe(box);
    watch.observe(box.firstElementChild);
    return () => watch.disconnect();
  }, [stay]);

  // An iPhone's keyboard covers the page instead of shrinking it.
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const fit = () => {
      if (view.scale > 1.01) return; // Zoomed in by hand.
      screen.current?.style.setProperty('--chat-h', `${view.height}px`);
      // No room for the home bar while the keyboard covers it.
      const typing = window.innerHeight - view.height > 150;
      screen.current?.style.setProperty('--chat-b', typing ? '0px' : 'env(safe-area-inset-bottom)');
      // It also slides the page up, in a home screen app only after the resize. Slide back, and follow it until then.
      if (view.offsetTop > 0 || window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
      screen.current?.style.setProperty('--chat-top', `${view.offsetTop}px`);
    };
    fit();
    const events = ['resize', 'scroll'] as const;
    events.forEach((e) => view.addEventListener(e, fit));
    return () => events.forEach((e) => view.removeEventListener(e, fit));
  }, []);

  // With the keyboard open an iPhone lets a finger drag the whole page away from under the chat.
  // Only what has something to scroll may move.
  useEffect(() => {
    const box = screen.current;
    if (!box) return;
    let from = { x: 0, y: 0 };
    const start = (e: TouchEvent) => { from = { x: e.touches[0].clientX, y: e.touches[0].clientY }; };
    const move = (e: TouchEvent) => {
      const target = e.target as Element;
      if (!e.cancelable || e.touches.length > 1 || target.closest('dialog')) return;
      if (target instanceof HTMLTextAreaElement && target.selectionStart !== target.selectionEnd) return; // Dragging the end of a selection.
      const down = from.y - e.touches[0].clientY;
      if (Math.abs(from.x - e.touches[0].clientX) > Math.abs(down)) return; // Reply ideas go sideways.
      for (let el: Element | null = target; el && el !== box; el = el.parentElement) {
        const room = down > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop;
        if (room > 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return;
      }
      e.preventDefault();
    };
    box.addEventListener('touchstart', start, { passive: true });
    box.addEventListener('touchmove', move, { passive: false });
    return () => {
      box.removeEventListener('touchstart', start);
      box.removeEventListener('touchmove', move);
    };
  }, []);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    open();
  });

  // One batch at a time, until nothing is left. An error stops it until the owner retries.
  useEffect(() => {
    if (!translate || !onTranslate || !left || untranslatable || translating.current) return;
    translating.current = true;
    onTranslate(l.id)
      .catch((err) => setUntranslatable((err as Error).message))
      .finally(() => { translating.current = false; });
  }, [translate, onTranslate, left, untranslatable, l.id]);

  const times = visitTimes(l.times);
  const digits = normalizePhone(l.phone);
  const phone = digits.length === 10 ? formatPhone(digits) : l.phone;
  const number = digits.length === 10 ? `+1${digits}` : l.phone;
  const call = `tel:${number}`;
  const map = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.address)}`;
  const outgoing = api?.outgoing;
  const own = profileOf(l);
  const choose = api?.onSuggest && (!profile || l.rules);

  function scrolled(box: HTMLElement) {
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 60) atEnd.current = true;
    // Only a move up is the owner's. New content also leaves a gap below for a moment.
    else if (box.scrollTop < lastTop.current) atEnd.current = false;
    lastTop.current = box.scrollTop;
  }

  const close = () => setSheet('');
  const change = (fields: LeadChange) => run(async () => { await onUpdate(l.id, fields); close(); });
  const thumbtack = `https://www.thumbtack.com/pro-inbox/messages/${encodeURIComponent(l.id)}`;
  const bookable = isBookable(l);
  const canBook = Boolean(onBook) && bookable;
  const signInAgain = jobberEnded && bookable;
  const unfinished = Boolean(l.booking) && bookable;
  const visit = l.booking?.visitId ? l.booking : null;
  const unconfirmed = !bookable && (l.status === 'open' || l.status === 'booked') ? confirmationProblem(l) : '';

  return (
    <div ref={screen} className="chat-in fixed inset-x-0 top-[var(--chat-top,0px)] z-40 flex h-[var(--chat-h,100dvh)] min-w-0 flex-col lg:static lg:z-auto lg:h-full lg:flex-1">
      <header className="flex shrink-0 items-center gap-1 border-b border-neutral-200 bg-white px-1.5 py-1.5 lg:px-4">
        <button onClick={onBack} aria-label="Назад к списку" className={`${ROUND} text-primary-700 hover:bg-neutral-100 lg:hidden`}><Icon name="back" size={26} /></button>
        <Avatar id={l.id} name={l.name} small />
        <div className="min-w-0 flex-1 pl-2">
          <h1 className="truncate font-heading text-[17px] font-bold leading-snug">{l.name}</h1>
          <p className="truncate text-[13px] text-neutral-600">{[statusLabel, l.category, own && profileName(own)].filter(Boolean).join(' · ')}</p>
        </div>
        {l.phone && (
          <a href={call} aria-label={`Позвонить: ${phone}`} className={`${ROUND} text-primary-700 hover:bg-neutral-100`}><Icon name="phone" /></a>
        )}
        <button onClick={() => setSheet('menu')} aria-label="Действия с заявкой" className={`${ROUND} text-primary-700 hover:bg-neutral-100`}><Icon name="more" /></button>
      </header>
      {(l.address || times.length > 0 || canBook || signInAgain || unfinished || visit) && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-0.5 border-b border-neutral-200 bg-white px-4 py-2 text-[13px]">
          {times.length === 1 && <p className={WHEN}><Icon name="clock" size={15} />{times[0]}</p>}
          {times.length > 1 && (
            <details className="open:w-full">
              <summary className={`${WHEN} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}><Icon name="clock" size={15} />{times[0]}<span className="text-primary-700 underline">ещё {times.length - 1}</span></summary>
              <ul className="max-h-32 overflow-y-auto pl-[21px] font-semibold text-primary-800">{times.slice(1).map((t) => <li key={t}>{t}</li>)}</ul>
            </details>
          )}
          {l.address && (
            <a href={map} target="_blank" rel="noopener noreferrer" aria-label={`Открыть на карте: ${l.address}`} className="flex min-h-11 min-w-0 items-center gap-1.5 text-primary-700">
              <Icon name="pin" size={15} /><span className="min-w-0 truncate underline underline-offset-4">{l.address}</span>
            </a>
          )}
          {visit && (
            <div className={unconfirmed && 'w-full'}>
              <div className="flex flex-wrap items-center gap-x-3">
                <p className="font-semibold text-primary-800">{visit.start ? `Записан на ${when(visit.start)}` : 'Визит записан'}{visit.end && `–${clock(visit.end)}`}</p>
                {visit.jobUrl && <a href={visit.jobUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-700">Открыть в Jobber</a>}
              </div>
              {unconfirmed && <p className="font-medium text-error">{unconfirmed}</p>}
            </div>
          )}
          {(canBook || signInAgain || unfinished) && (
            <div className="flex flex-wrap items-center gap-x-3">
              {unfinished && <p>{visit ? 'Клиенту визит ещё не подтверждён.' : 'Запись в Jobber не закончена.'}</p>}
              {canBook && <button onClick={() => setBooking(true)} className="min-h-11 text-sm font-semibold text-primary-700">{l.booking ? 'Продолжить' : 'Запланировать в Jobber'}</button>}
              {signInAgain && (
                <p className="font-medium text-error">
                  Вход в Jobber закончился. <a href="/admin/settings#jobber" className="inline-flex min-h-11 items-center text-primary-700 underline underline-offset-4">Войдите в Jobber заново</a>
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <div
        ref={feed} tabIndex={0} role="region" aria-label="Переписка"
        onScroll={(e) => scrolled(e.currentTarget)}
        className="chat-wall relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-2 px-3 py-4 text-[15px] leading-normal [overflow-wrap:anywhere]">
          {(l.description || l.details.length > 0 || l.attachments.length > 0 || l.estimate || l.leadPrice) && (
            <>
              <p className={SERVICE}>Заявка, {dayLabel(l.createdAt).toLowerCase()}</p>
              <div className={`${BUBBLE} ${THEIRS}`}>
                {l.description && <Text text={l.description} ru={translate ? l.descriptionRu : undefined} />}
                <Files list={l.attachments} photoUrl={(n, big) => photoUrl(l.id, '', n, big)} />
                {l.details.length > 0 && (
                  <details open={!hasMessages}>
                    <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-primary-700">Ответы на вопросы: {l.details.length}</summary>
                    <dl className="pb-1 text-sm">
                      {l.details.map((d, i) => (
                        <div key={i} className="mb-1.5">
                          <dt className="text-neutral-600">{(translate && l.detailsRu?.[d.question]) || d.question}</dt>
                          <dd className="font-medium">
                            {(translate && l.detailsRu?.[d.answer]) || d.answer}
                            {translate && l.detailsRu?.[d.answer] && l.detailsRu[d.answer] !== d.answer && <span lang="en" className="block font-normal text-neutral-600">{d.answer}</span>}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                )}
                <p className="mt-0.5 text-right text-xs text-neutral-600">{clock(l.createdAt)}</p>
              </div>
              {(l.estimate || l.leadPrice) && (
                <p className={SERVICE}>{[l.estimate && `Оценка: ${l.estimate}`, l.leadPrice && `Цена лида: ${l.leadPrice}`].filter(Boolean).join(' · ')}</p>
              )}
            </>
          )}
          {l.trial && (l.trial.reply ? (
            <section aria-label="Пробный ответ" className={`${BUBBLE} self-end rounded-br-md border-2 border-dashed border-primary-600 bg-white`}>
              <p className="text-[13px] font-semibold text-primary-700">ИИ ответил бы так</p>
              <Text text={l.trial.reply} ru={translate ? l.trial.russian : undefined} />
              <p className="mt-0.5 text-right text-xs text-neutral-600">Не отправлено · {clock(l.trial.at)}</p>
            </section>
          ) : <p className={SERVICE}>Пробный режим: ИИ промолчал бы. {l.trial.silent}</p>)}
          {hasMessages && (
            <ol className="flex flex-col">
              {l.messages.map((m, i) => {
                const date = dayLabel(m.sentAt);
                const prev = l.messages[i - 1];
                const newDay = !prev || dayLabel(prev.sentAt) !== date;
                const ours = m.from === 'business';
                return (
                  <Fragment key={m.id}>
                    {newDay && <li className={`${SERVICE} mb-2 ${prev ? 'mt-4' : ''}`}>{date}</li>}
                    {m.id === firstNew && <li className={`${SERVICE} my-2 font-semibold text-primary-700`}>Новые сообщения</li>}
                    <li className={`${BUBBLE} ${ours ? OURS : THEIRS} ${newDay ? '' : prev.from === m.from ? 'mt-1' : 'mt-3'}`}>
                      <span className="sr-only">{ours ? 'Вы: ' : 'Клиент: '}</span>
                      {m.text && <Text text={m.text} ru={translate ? m.ru : undefined} light={ours} />}
                      <Files list={m.attachments} light={ours} photoUrl={(n, big) => photoUrl(l.id, m.id, n, big)} />
                      <p className={`mt-0.5 flex items-center justify-end gap-1 text-xs ${ours ? 'text-primary-200' : 'text-neutral-600'}`}>
                        {isAutoSent(l, m) && <><Icon name="spark" size={12} />ИИ ·</>} {clock(m.sentAt)}
                      </p>
                    </li>
                  </Fragment>
                );
              })}
            </ol>
          )}
          {l.auto && (
            <section aria-label="Автоответы" className={SERVICE}>
              {l.auto.stopped ? autoEntryText(l.auto.log.at(-1)!)
                : l.auto.replyAt ? 'ИИ готовит ответ.'
                  : l.auto.followUpAt ? `ИИ ждёт клиента. Напоминание ${when(l.auto.followUpAt)}.` : l.auto.remindOnly ? 'Отвечаете вы. ИИ только напомнит, если клиент замолчит.' : 'ИИ ждёт клиента.'}
              {!l.auto.stopped && <button disabled={busy} onClick={() => run(() => onUpdate(l.id, { stopAuto: true }))} className="block min-h-11 w-full font-semibold text-primary-700 disabled:opacity-50">Остановить ИИ в этом чате</button>}
            </section>
          )}
          {translate && left > 0 && !untranslatable && <p role="status" className={SERVICE}>Перевожу…</p>}
          {translate && untranslatable && (
            <div role="alert" className={SERVICE}>
              Перевод не получился. {untranslatable}
              <button onClick={() => setUntranslatable('')} className="block min-h-11 w-full font-semibold text-primary-700">Повторить</button>
            </div>
          )}
          {api && l.unsent && (
            <div className={SERVICE}>
              Статус не дошёл до Thumbtack.
              <button disabled={busy} onClick={() => run(() => onUpdate(l.id, { resend: true }))} className="block min-h-11 w-full font-semibold text-primary-700 disabled:opacity-50">Отправить ещё раз</button>
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-neutral-200 bg-white pb-[var(--chat-b,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-3xl px-2 py-2">
          {error && !sheet && <p role="alert" className="px-2 pb-2 text-sm text-error">{error}</p>}
          {api ? (
            <form onSubmit={(e) => { e.preventDefault(); atEnd.current = true; setChoosing(false); setKept(''); if (!outgoing) run(() => api.onSend(l.id, api.draft)); }}>
              {choose && (
                <div className="flex flex-wrap items-center gap-2 px-2 pb-2">
                  <p className="text-sm font-semibold">По чьим правилам отвечать?</p>
                  {PROFILES.map((p) => (
                    <button
                      key={p.id} type="button" disabled={busy || thinking} aria-pressed={profile === p.id}
                      onClick={() => run(() => onUpdate(l.id, { rules: p.id }))}
                      className={profile === p.id ? `${CHIP} bg-primary-800 text-white` : CHIP}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
              {api.onSuggest && profile && !api.ready[profile] && (
                <p className="px-2 pb-2 text-sm text-neutral-600">
                  Чтобы ИИ писал ответы для {profileName(profile)}, <a href={`/admin/settings?business=${profile}`} className="text-primary-700 underline underline-offset-4">заполните настройки</a>.
                </p>
              )}
              {api.suggested && api.suggested.reply === api.draft && (
                <p className="mx-1 mb-2 max-h-28 overflow-y-auto border-l-3 border-primary-600 pl-3 text-sm text-neutral-600"><b className="block text-[13px] text-primary-700">По-русски</b>{api.suggested.russian}</p>
              )}
              {/* Always here: a screen reader announces only what changes inside. */}
              <div role="status">
                {api.draft.trim() && api.suggested?.warning && <p className="px-2 pb-2 text-sm font-medium text-error">{api.suggested.warning}</p>}
                {api.draft.trim() && api.suggested?.noSchedule && <p className="px-2 pb-2 text-sm font-medium text-error">Расписание Jobber не загрузилось, время в ответе не проверено</p>}
              </div>
              <p role="status" className={kept ? 'px-2 pb-2 text-sm text-neutral-600' : 'sr-only'}>
                {kept && <>Правило для {kept} сохранено. <a href={`/admin/settings?business=${profile}`} className="text-primary-700 underline underline-offset-4">Все правила</a></>}
              </p>
              {outgoing && (
                <div role="status" className="mb-2 flex min-h-11 items-center justify-between gap-3 overflow-hidden rounded-full bg-primary-100 pl-4 pr-1 text-sm font-semibold">
                  {outgoing === 'waiting' ? 'Сейчас отправлю' : 'Отправляю…'}
                  {outgoing === 'waiting' && (
                    <button type="button" onClick={() => api.onTakeBack(l.id)} className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-primary-700"><Icon name="undo" size={18} />Отменить</button>
                  )}
                </div>
              )}
              {showIdeas && !outgoing && <Ideas list={ideas} loading={ideating === moment} onPick={pick} onMore={think} onHide={() => { setChoosing(false); setIdeas(false); }} />}
              {aiReady && !outgoing && (wishing ? (
                <div className="mb-2">
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => setWishing(false)} aria-label="Закрыть подсказку для ИИ" className={`${ROUND} text-neutral-600`}><Icon name="close" size={20} /></button>
                  <input
                    autoFocus aria-label="Что ответить, по-русски" value={wish} onChange={(e) => setWish(e.target.value)} maxLength={1000} disabled={thinking}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); suggest(wish); } }}
                    placeholder="Ответ по-русски"
                    className="min-h-11 min-w-0 flex-1 rounded-full bg-primary-100 px-4 text-base placeholder:text-neutral-600"
                  />
                  <Mic disabled={thinking} onError={setError} onText={(text) => setWish((w) => `${w} ${text}`.trim().slice(0, 1000))} />
                  <button type="button" disabled={thinking} onClick={() => suggest(wish)} aria-label="Составить ответ" className={`${ROUND} bg-primary-100 text-primary-700 disabled:opacity-50`}>
                    <span className={thinking ? 'animate-pulse' : ''}><Icon name="spark" /></span>
                  </button>
                </div>
                <label className="ml-12 flex min-h-11 items-center gap-2.5 text-sm">
                  <input type="checkbox" checked={keep} disabled={thinking} onChange={(e) => setKeep(e.target.checked)} className="size-5 shrink-0 accent-primary-700" />
                  Запомнить как правило для {profile && profileName(profile)}
                </label>
                </div>
              ) : (
                <div className="mb-2 flex flex-wrap gap-2">
                  <button type="button" disabled={thinking} onClick={() => setWishing(true)} className={CHIP}>
                    <Icon name={api.draft.trim() ? 'spark' : 'mic'} size={16} />{thinking ? 'ИИ пишет…' : api.draft.trim() ? 'Изменить с ИИ' : 'Написать по-русски'}
                  </button>
                  {!showIdeas && (!api.draft.trim() || isIdea) && (
                    <button type="button" onClick={showMore} className={CHIP}><Icon name="spark" size={16} />Варианты</button>
                  )}
                </div>
              ))}
              <div className="flex items-end gap-1.5">
                <textarea
                  aria-label="Ответ клиенту" placeholder="Сообщение клиенту" value={api.draft} onChange={(e) => { setChoosing(false); api.onDraft(e.target.value); }} rows={1} maxLength={16_000} readOnly={Boolean(outgoing)}
                  className="field-sizing-content max-h-40 min-h-11 min-w-0 flex-1 resize-none rounded-[22px] bg-neutral-100 px-4 py-2.5 text-base leading-6 placeholder:text-neutral-600"
                />
                <button disabled={busy || Boolean(outgoing) || !api.draft.trim()} aria-label="Отправить в Thumbtack" className={`${ROUND} bg-primary-700 text-white transition-transform active:scale-90 disabled:bg-neutral-200 disabled:text-neutral-600`}><Icon name="send" /></button>
              </div>
            </form>
          ) : (
            <a href={thumbtack} target="_blank" rel="noopener noreferrer" className={`${CHIP} w-full justify-center`}>Ответить в Thumbtack</a>
          )}
        </div>
      </div>

      {onBook && <BookingSheet lead={l} open={booking} onBook={onBook} onClose={() => setBooking(false)} />}

      <Sheet open={sheet !== ''} title={sheet === 'delete' ? 'Удалить чат?' : sheet === 'refuse' ? 'Кто отказался?' : l.name} onClose={close}>
        {sheet === 'delete' ? (
          <>
            <p className="text-sm">Заявка и переписка удалятся из админки навсегда.</p>
            <button disabled={busy} onClick={() => run(() => onDelete(l.id))} className="btn btn-md mt-4 w-full bg-error text-white disabled:opacity-50">Удалить</button>
          </>
        ) : sheet === 'refuse' ? (
          <>
            <p className="text-sm">Отметка может быть видна клиенту в Thumbtack.</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {(['customer', 'pro'] as const).map((lostBy) => (
                <button key={lostBy} disabled={busy} onClick={() => change({ status: 'lost', lostBy })} className="btn btn-md btn-secondary disabled:opacity-50">{lostBy === 'pro' ? 'Я' : 'Клиент'}</button>
              ))}
            </div>
          </>
        ) : (
          <div className="divide-y divide-neutral-200">
            {l.phone && <a href={call} className={ITEM}>{phone}<Icon name="phone" size={18} /></a>}
            {l.phone && <a href={`sms:${number}`} className={ITEM}>Написать СМС<Icon name="message" size={18} /></a>}
            {l.address && <a href={map} target="_blank" rel="noopener noreferrer" className={`${ITEM} py-2`}>{l.address}<Icon name="pin" size={18} /></a>}
            {needsReply(l) && <button disabled={busy} onClick={() => change({ answered: true })} className={ITEM}>Я ответил</button>}
            {ACTIONS[l.status].map((a) => (
              <button key={a.to} disabled={busy} onClick={() => (api && a.to === 'lost' ? setSheet('refuse') : change({ status: a.to }))} className={ITEM}>{a.label}</button>
            ))}
            <button disabled={busy} onClick={() => run(() => onUnread(l.id))} className={ITEM}>Отметить непрочитанным</button>
            {onTranslate && (
              <button role="switch" aria-checked={translate} onClick={() => { setUntranslatable(''); setTranslation(!translate); }} className={ITEM}>
                Перевод на русский
                <span aria-hidden="true" className={`flex h-7 w-12 items-center rounded-full p-0.5 transition-colors ${translate ? 'justify-end bg-primary-700' : 'bg-neutral-400'}`}><span className="size-6 rounded-full bg-[#fff]" /></span>
              </button>
            )}
            <a href={thumbtack} target="_blank" rel="noopener noreferrer" className={ITEM}>Открыть в Thumbtack<Icon name="link" size={18} /></a>
            <button onClick={() => setSheet('delete')} className={`${ITEM} text-error`}>Удалить</button>
          </div>
        )}
        {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}
      </Sheet>
    </div>
  );
}
