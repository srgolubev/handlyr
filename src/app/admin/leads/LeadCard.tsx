'use client';

import { useState } from 'react';
import { formatPhone, normalizePhone } from '@/lib/admin/contacts';
import { draftFit, lastActivity, needsReply, type Attachment, type Lead, type LeadStatus } from '@/lib/admin/leads';
import { clock, when } from './format';

const ACTIONS: Record<LeadStatus, { label: string; to: LeadStatus }[]> = {
  open: [{ label: 'Назначено', to: 'booked' }, { label: 'Отказ', to: 'lost' }],
  booked: [{ label: 'Сделано', to: 'done' }, { label: 'Вернуть в работу', to: 'open' }, { label: 'Отказ', to: 'lost' }],
  done: [{ label: 'Вернуть в работу', to: 'open' }],
  lost: [{ label: 'Вернуть в работу', to: 'open' }],
  archived: [{ label: 'Вернуть в работу', to: 'open' }],
};

const QUIET = 'min-h-11 rounded-lg px-3 text-sm font-medium text-primary-700 hover:bg-neutral-100 disabled:opacity-50';

export type LeadChange = { status?: LeadStatus; lostBy?: Lead['lostBy']; answered?: true; resend?: true };

function Files({ list }: { list: Attachment[] }) {
  return list.map((a, i) => (
    <a key={i} href={a.url} target="_blank" rel="noopener noreferrer" className="mr-3 inline-block text-sm text-primary-700 underline underline-offset-4">
      {a.name}
    </a>
  ));
}

export default function LeadCard({ lead: l, statusLabel, onUpdate, onDelete, api }: {
  lead: Lead;
  statusLabel: string;
  onUpdate: (id: string, change: LeadChange) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  /** Present when replies can go through the Thumbtack API. */
  api?: {
    draft: string;
    onDraft: (text: string) => void;
    onOpen: (id: string) => Promise<Lead>;
    onSend: (id: string, text: string) => Promise<void>;
    suggested?: { reply: string; russian: string };
    onSuggest?: (id: string, wish?: string, current?: string) => Promise<void>;
  };
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [thinking, setThinking] = useState(false);
  const [wish, setWish] = useState('');

  async function run(action: () => Promise<void>) {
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

  function toggle() {
    setOpen(!open);
    if (open || !api) return;
    run(async () => {
      const fresh = await api.onOpen(l.id);
      if (!api.draft && needsReply(fresh) && draftFit(fresh) === 'yes') suggest();
    });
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

  const digits = normalizePhone(l.phone);
  const last = l.messages.at(-1);
  const preview = last ? `${last.from === 'business' ? 'Вы: ' : ''}${last.text || 'Вложение'}` : l.description;

  return (
    <li className="card p-4">
      <h2 className="font-heading text-lg font-bold">{l.name}</h2>
      <p className="text-sm text-neutral-600">{[statusLabel, l.category, when(lastActivity(l))].filter(Boolean).join(' · ')}</p>
      {l.address && <p className="text-sm text-neutral-600">{l.address}</p>}
      {l.times.slice(0, open ? undefined : 1).map((t) => (
        <p key={t.start} className="text-sm font-semibold text-primary-800">{when(t.start)}{t.end && `–${clock(t.end)}`}</p>
      ))}
      {!open && preview && <p className="mt-2 line-clamp-3 text-[15px] leading-relaxed [overflow-wrap:anywhere]">{preview}</p>}

      {open && (
        <div className="mt-3 flex flex-col gap-3 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
          {l.description && <p className="whitespace-pre-line">{l.description}</p>}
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
          {l.messages.length > 0 && (
            <ol aria-label="Переписка" className="flex flex-col gap-2">
              {l.messages.map((m) => (
                <li key={m.id} className={`max-w-[85%] rounded-xl px-3 py-2 ${m.from === 'business' ? 'self-end bg-primary-100' : 'self-start bg-neutral-100'}`}>
                  <p className="text-xs text-neutral-600">{m.from === 'business' ? 'Вы' : l.name} · {when(m.sentAt)}</p>
                  {m.text && <p className="whitespace-pre-line">{m.text}</p>}
                  <Files list={m.attachments} />
                </li>
              ))}
            </ol>
          )}
          {api && (
            <form onSubmit={(e) => { e.preventDefault(); run(() => api.onSend(l.id, api.draft)); }}>
              <textarea
                value={api.draft} onChange={(e) => api.onDraft(e.target.value)} rows={3} maxLength={16_000}
                placeholder="Ответ клиенту" aria-label={`Ответ клиенту: ${l.name}`}
                className="field-sizing-content min-h-24 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base"
              />
              {thinking && <p role="status" className="text-sm text-neutral-600">ИИ пишет черновик…</p>}
              {api.suggested && api.suggested.reply === api.draft && (
                <p className="text-sm text-neutral-600">По-русски: {api.suggested.russian}</p>
              )}
              {api.onSuggest && draftFit(l) !== 'no' && (
                <div className="my-2 flex flex-wrap gap-2">
                  <input
                    value={wish} onChange={(e) => setWish(e.target.value)} maxLength={1000}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); suggest(wish); } }}
                    placeholder="Что сказать или изменить" aria-label={`Пожелание к черновику: ${l.name}`}
                    className="min-h-11 min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 text-base"
                  />
                  <button type="button" disabled={thinking} onClick={() => suggest(wish)} className={QUIET}>
                    {api.draft.trim() ? 'Переписать' : 'Набросать'}
                  </button>
                  {draftFit(l) === 'unknown' && <p className="w-full text-xs text-neutral-600">Черновик пишется по ценам и правилам Handlyr.</p>}
                </div>
              )}
              <button disabled={busy || !api.draft.trim()} className="btn btn-md btn-secondary mt-1 w-full">
                {busy ? 'Подождите…' : 'Отправить в Thumbtack'}
              </button>
            </form>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <a href="https://www.thumbtack.com/pro-inbox" target="_blank" rel="noopener noreferrer" className="btn btn-md btn-secondary flex-1">Открыть Thumbtack</a>
        {l.phone && <a href={`tel:${digits.length === 10 ? `+1${digits}` : l.phone}`} className="btn btn-md btn-outline-dark flex-1">{digits.length === 10 ? formatPhone(digits) : l.phone}</a>}
      </div>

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
        <div className="mt-2 flex flex-wrap gap-1">
          {needsReply(l) && <button disabled={busy} onClick={() => run(() => onUpdate(l.id, { answered: true }))} className={QUIET}>Я ответил</button>}
          {ACTIONS[l.status].map((a) => (
            <button key={a.to} disabled={busy} onClick={() => (api && a.to === 'lost' ? setRefusing(true) : run(() => onUpdate(l.id, { status: a.to })))} className={QUIET}>{a.label}</button>
          ))}
          <button aria-expanded={open} onClick={toggle} className={QUIET}>{open ? 'Свернуть' : api ? 'Открыть и ответить' : 'Подробнее'}</button>
          {open && <button onClick={() => setConfirming(true)} className={QUIET}>Удалить</button>}
        </div>
      )}
      {api && l.unsent && (
        <p className="mt-2 text-sm text-neutral-600">
          Статус не дошёл до Thumbtack.
          <button disabled={busy} onClick={() => run(() => onUpdate(l.id, { resend: true }))} className={QUIET}>Отправить ещё раз</button>
        </p>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}
    </li>
  );
}
