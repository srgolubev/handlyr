'use client';

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatPhone, normalizePhone } from '@/lib/admin/contacts';
import { autoEntryText, isAutoSent, needsReply, untranslated, type Attachment, type Lead, type LeadStatus } from '@/lib/admin/leads';
import { PROFILES, profileName, profileOf, rulesFor, type ProfileId } from '@/lib/admin/rules';
import { clock, day, when } from './format';
import Mic from './Mic';
import { setTranslation, useTranslation } from './translation';

const ACTIONS: Record<LeadStatus, { label: string; to: LeadStatus }[]> = {
  open: [{ label: 'Назначено', to: 'booked' }, { label: 'Отказ', to: 'lost' }],
  booked: [{ label: 'Сделано', to: 'done' }, { label: 'Вернуть в работу', to: 'open' }, { label: 'Отказ', to: 'lost' }],
  done: [{ label: 'Вернуть в работу', to: 'open' }],
  lost: [{ label: 'Вернуть в работу', to: 'open' }],
  archived: [{ label: 'Вернуть в работу', to: 'open' }],
};

const QUIET = 'min-h-11 rounded-lg px-3 text-sm font-medium text-primary-700 hover:bg-neutral-100 disabled:opacity-50';
const PILL = 'min-h-11 rounded-full border px-4 text-sm font-semibold';

export type LeadChange = { status?: LeadStatus; lostBy?: Lead['lostBy']; answered?: true; resend?: true; rules?: ProfileId; stopAuto?: true };

function Files({ list }: { list: Attachment[] }) {
  return list.map((a, i) => (
    <a key={i} href={a.url} target="_blank" rel="noopener noreferrer" className="mr-3 inline-block text-sm text-primary-700 underline underline-offset-4">
      {a.name}
    </a>
  ));
}

function Text({ text, ru }: { text: string; ru?: string }) {
  return (
    <>
      <p lang="en" className="whitespace-pre-line">{text}</p>
      {ru && ru !== text && <p className="mt-1.5 whitespace-pre-line border-t border-neutral-300 pt-1.5 text-neutral-600">{ru}</p>}
    </>
  );
}

export default function Chat({ lead: l, statusLabel, onBack, onUpdate, onDelete, onTranslate, api }: {
  lead: Lead;
  statusLabel: string;
  onBack: () => void;
  onUpdate: (id: string, change: LeadChange) => Promise<Lead>;
  onDelete: (id: string) => Promise<void>;
  /** Present when Claude can translate. */
  onTranslate?: (id: string) => Promise<Lead>;
  /** Present when replies can go through the Thumbtack API. */
  api?: {
    draft: string;
    onDraft: (text: string) => void;
    onLoad: (id: string) => Promise<Lead>;
    onSend: (id: string, text: string) => Promise<void>;
    suggested?: { reply: string; russian: string };
    onSuggest?: (id: string, wish?: string, current?: string) => Promise<void>;
    /** Businesses whose reply settings are filled in. */
    ready: Record<ProfileId, boolean>;
  };
}) {
  const [confirming, setConfirming] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [thinking, setThinking] = useState(false);
  const [wish, setWish] = useState('');
  const [untranslatable, setUntranslatable] = useState('');
  const translating = useRef(false);
  const opened = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const translate = useTranslation() && Boolean(onTranslate);
  const profile = rulesFor(l);
  const left = untranslated(l);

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
    try {
      await api.onSuggest(l.id, request, api.draft);
      setWish('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setThinking(false);
    }
  }

  function suggestFirst(fresh: Lead) {
    const by = rulesFor(fresh);
    if (fresh.auto && !fresh.auto.stopped) return; // The AI is about to answer by itself.
    if (api && !api.draft && needsReply(fresh) && by && api.ready[by]) suggest();
  }

  async function open() {
    if (!api) return;
    await run(async () => suggestFirst(await api.onLoad(l.id)));
  }

  // History, translations and the draft come in one by one and push the page down.
  // Stay at the newest message until the owner does something. A new request is read from the top.
  useLayoutEffect(() => {
    if (touched.current) return;
    if (l.messages.length) end.current?.scrollIntoView({ block: 'end', behavior: 'instant' });
    else window.scrollTo({ top: 0, behavior: 'instant' });
  });

  useEffect(() => {
    const touch = () => { touched.current = true; };
    const events = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, touch));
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

  const digits = normalizePhone(l.phone);
  const own = profileOf(l);
  const choose = api?.onSuggest && (!profile || l.rules);

  return (
    <div className="mx-auto max-w-2xl px-4 py-4">
      <div className="flex items-start gap-2">
        <button onClick={onBack} aria-label="Назад к списку" className="-ml-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-2xl text-primary-700 hover:bg-neutral-100">←</button>
        <div className="min-w-0 flex-1 pt-1.5 [overflow-wrap:anywhere]">
          <h1 className="font-heading text-xl font-bold">{l.name}</h1>
          <p className="text-sm text-neutral-600">{[own && profileName(own), statusLabel, l.category].filter(Boolean).join(' · ')}</p>
          {l.address && <p className="text-sm text-neutral-600">{l.address}</p>}
          {l.times.map((t) => (
            <p key={t.start} className="text-sm font-semibold text-primary-800">{when(t.start)}{t.end && `–${clock(t.end)}`}</p>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <a href={`https://www.thumbtack.com/pro-inbox/messages/${encodeURIComponent(l.id)}`} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-dark min-h-11">Открыть Thumbtack</a>
        {l.phone && <a href={`tel:${digits.length === 10 ? `+1${digits}` : l.phone}`} className="btn btn-sm btn-outline-dark min-h-11">{digits.length === 10 ? formatPhone(digits) : l.phone}</a>}
        {onTranslate && (
          <button
            aria-pressed={translate} onClick={() => { setUntranslatable(''); setTranslation(!translate); }}
            className={`${PILL} ${translate ? 'border-primary-800 bg-primary-100 text-primary-800' : 'border-neutral-300 bg-white text-neutral-600'}`}
          >
            {translate ? 'Перевод включён' : 'Перевод выключен'}
          </button>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-3 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
        {(l.description || l.details.length > 0 || l.attachments.length > 0 || l.estimate || l.leadPrice) && (
          <details open={!l.messages.length} className="card px-4 py-1">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Заявка</summary>
            <div className="flex flex-col gap-3 pb-3">
              {l.description && <div><Text text={l.description} ru={translate ? l.descriptionRu : undefined} /></div>}
              {l.details.length > 0 && (
                <dl className="text-sm">
                  {l.details.map((d, i) => (
                    <div key={i} className="mb-1.5">
                      <dt className="text-neutral-600">{d.question}</dt>
                      <dd className="font-medium">{d.answer}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {l.attachments.length > 0 && <div><Files list={l.attachments} /></div>}
              {(l.estimate || l.leadPrice) && (
                <p className="text-sm text-neutral-600">
                  {[l.estimate && `Оценка: ${l.estimate}`, l.leadPrice && `Цена лида: ${l.leadPrice}`].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
          </details>
        )}
        {l.trial && (
          <section aria-label="Пробный ответ" className="rounded-xl border border-dashed border-primary-800 px-3 py-2">
            <p className="text-sm font-semibold">{l.trial.reply ? 'Пробный режим: ИИ ответил бы так' : 'Пробный режим: ИИ промолчал бы'}</p>
            {l.trial.reply ? <div className="mt-1"><Text text={l.trial.reply} ru={translate ? l.trial.russian : undefined} /></div> : <p className="mt-1">{l.trial.silent}</p>}
            <p className="mt-1 text-xs text-neutral-600">{when(l.trial.at)} · Клиенту не отправлено</p>
          </section>
        )}
        {l.messages.length > 0 && (
          <ol aria-label="Переписка" className="flex flex-col gap-2">
            {l.messages.map((m, i) => {
              const date = day(m.sentAt);
              return (
                <Fragment key={m.id}>
                  {(i === 0 || day(l.messages[i - 1].sentAt) !== date) && <li className="mt-2 text-center text-xs text-neutral-600">{date}</li>}
                  <li className={`max-w-[88%] rounded-xl px-3 py-2 ${m.from === 'business' ? 'self-end bg-primary-100' : 'self-start bg-neutral-100'}`}>
                    {m.text && <Text text={m.text} ru={translate ? m.ru : undefined} />}
                    <Files list={m.attachments} />
                    <p className="mt-1 text-xs text-neutral-600">{m.from === 'customer' ? '' : isAutoSent(l, m) ? 'ИИ · ' : 'Вы · '}{clock(m.sentAt)}</p>
                  </li>
                </Fragment>
              );
            })}
          </ol>
        )}
        {l.auto && (
          <section aria-label="Автоответы" className="rounded-xl border border-primary-800 px-3 py-2 text-sm">
            <p>
              {l.auto.stopped ? autoEntryText(l.auto.log.at(-1)!)
                : l.auto.replyAt ? 'ИИ готовит ответ.'
                  : l.auto.followUpAt ? `ИИ ждёт клиента. Напоминание ${when(l.auto.followUpAt)}.` : 'ИИ ждёт клиента.'}
            </p>
            {!l.auto.stopped && <button disabled={busy} onClick={() => run(() => onUpdate(l.id, { stopAuto: true }))} className={`${QUIET} -ml-3`}>Остановить ИИ в этом чате</button>}
          </section>
        )}
      </div>
      {translate && left > 0 && !untranslatable && <p role="status" className="mt-2 text-sm text-neutral-600">Перевожу…</p>}
      {translate && untranslatable && (
        <p role="alert" className="mt-2 text-sm text-error">
          Перевод не получился. {untranslatable}
          <button onClick={() => setUntranslatable('')} className={QUIET}>Повторить</button>
        </p>
      )}

      {api && (
        <form onSubmit={(e) => { e.preventDefault(); run(() => api.onSend(l.id, api.draft)); }} className="mt-4 border-t border-neutral-200 pt-4">
          {choose && (
            <div className="mb-3 rounded-xl bg-primary-100 p-3">
              <p className="text-sm font-semibold">По чьим правилам отвечать?</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {PROFILES.map((p) => (
                  <button
                    key={p.id} type="button" disabled={busy || thinking} aria-pressed={profile === p.id}
                    onClick={() => run(async () => suggestFirst(await onUpdate(l.id, { rules: p.id })))}
                    className={`${PILL} ${profile === p.id ? 'border-primary-800 bg-primary-800 text-white' : 'border-neutral-300 bg-white text-neutral-600'}`}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {api.onSuggest && profile && !api.ready[profile] && (
            <p className="mb-3 text-sm text-neutral-600">
              Чтобы ИИ писал ответы для {profileName(profile)}, <a href={`/admin/settings?business=${profile}`} className="text-primary-700 underline underline-offset-4">заполните настройки</a>.
            </p>
          )}
          {api.onSuggest && profile && api.ready[profile] && (
            <div className="mb-3">
              <label htmlFor="wish" className="text-sm font-semibold">Что ответить, по-русски</label>
              <div className="mt-1 flex gap-2">
                <input
                  id="wish" value={wish} onChange={(e) => setWish(e.target.value)} maxLength={1000}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); suggest(wish); } }}
                  placeholder="Например: могу завтра в 10"
                  className="min-h-11 min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 text-base"
                />
                <Mic disabled={thinking} onError={setError} onText={(text) => setWish((w) => `${w} ${text}`.trim().slice(0, 1000))} />
              </div>
              <button type="button" disabled={thinking} onClick={() => suggest(wish)} className={`${QUIET} -ml-3`}>
                {thinking ? 'ИИ пишет…' : api.draft.trim() ? 'Переписать ответ' : 'Составить ответ'}
              </button>
            </div>
          )}
          <label htmlFor="reply" className="text-sm font-semibold">Ответ клиенту</label>
          <textarea
            id="reply" value={api.draft} onChange={(e) => api.onDraft(e.target.value)} rows={3} maxLength={16_000}
            className="field-sizing-content mt-1 min-h-24 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base"
          />
          {api.suggested && api.suggested.reply === api.draft && (
            <p className="text-sm text-neutral-600">По-русски: {api.suggested.russian}</p>
          )}
          <button disabled={busy || !api.draft.trim()} className="btn btn-md btn-secondary mt-2 w-full disabled:opacity-50">
            {busy ? 'Подождите…' : 'Отправить в Thumbtack'}
          </button>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}

      {confirming ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-primary-100 p-3">
          <span className="text-sm font-semibold">Удалить лид и переписку навсегда?</span>
          <button disabled={busy} onClick={() => run(() => onDelete(l.id))} className="btn btn-sm btn-secondary">Удалить</button>
          <button onClick={() => setConfirming(false)} className="btn btn-sm">Отмена</button>
        </div>
      ) : refusing ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-primary-100 p-3">
          <span className="w-full text-sm"><b>Кто отказался?</b> Отметка может быть видна клиенту в Thumbtack.</span>
          {(['customer', 'pro'] as const).map((lostBy) => (
            <button key={lostBy} disabled={busy} onClick={() => run(async () => { await onUpdate(l.id, { status: 'lost', lostBy }); setRefusing(false); })} className="btn btn-sm btn-secondary">
              {lostBy === 'pro' ? 'Я' : 'Клиент'}
            </button>
          ))}
          <button onClick={() => setRefusing(false)} className="btn btn-sm">Отмена</button>
        </div>
      ) : (
        <div className="-mx-3 mt-2 flex flex-wrap gap-1">
          {needsReply(l) && <button disabled={busy} onClick={() => run(() => onUpdate(l.id, { answered: true }))} className={QUIET}>Я ответил</button>}
          {ACTIONS[l.status].map((a) => (
            <button key={a.to} disabled={busy} onClick={() => (api && a.to === 'lost' ? setRefusing(true) : run(() => onUpdate(l.id, { status: a.to })))} className={QUIET}>{a.label}</button>
          ))}
          <button onClick={() => setConfirming(true)} className={QUIET}>Удалить</button>
        </div>
      )}
      {api && l.unsent && (
        <p className="mt-2 text-sm text-neutral-600">
          Статус не дошёл до Thumbtack.
          <button disabled={busy} onClick={() => run(() => onUpdate(l.id, { resend: true }))} className={QUIET}>Отправить ещё раз</button>
        </p>
      )}
      <div ref={end} />
    </div>
  );
}
