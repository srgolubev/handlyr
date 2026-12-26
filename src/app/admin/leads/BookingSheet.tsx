'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookingDraft } from '@/lib/admin/bookingDraft';
import { bookingErrors, confirmation, endFrom, endOn, firstNameOf, LIMITS, type BookingForm } from '@/lib/admin/bookingForm';
import { call } from '../api';
import Sheet from '../Sheet';
import { when } from './format';

const INPUT = 'mt-1 block min-h-11 w-full min-w-0 rounded-xl border bg-white px-3 py-2 text-base text-text-dark';
const LABEL = 'block min-w-0 text-sm text-neutral-600';
const CHECK_AFTER = 700;
const NOT_CHECKED = 'Не удалось проверить расписание Jobber.';

const urlOf = (leadId: string) => `/api/admin/leads/${leadId}/booking/draft`;

/** The form for scheduling a lead in Jobber. Closing it asks first when something was changed. */
export default function BookingSheet({ leadId, open, onClose }: { leadId: string; open: boolean; onClose: () => void }) {
  const [asking, setAsking] = useState(false);
  const edited = useRef(false);
  /** Where the owner was typing before the question. */
  const place = useRef<Element | null>(null);

  useEffect(() => {
    if (asking || !place.current) return;
    (place.current as HTMLElement).focus();
    place.current = null;
  }, [asking]);

  function leave() {
    edited.current = false;
    place.current = null;
    setAsking(false);
    onClose();
  }

  function close() {
    if (!open) return;
    if (asking) return setAsking(false);
    if (!edited.current) return leave();
    place.current = document.activeElement;
    setAsking(true);
  }

  return (
    <Sheet open={open} title={asking ? 'Закрыть без сохранения?' : 'Запланировать в Jobber'} onClose={close}>
      {asking && (
        <>
          <p className="text-sm">Ваши правки в форме пропадут.</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" autoFocus onClick={() => setAsking(false)} className="btn btn-md btn-secondary">Остаться</button>
            <button type="button" onClick={leave} className="btn btn-md bg-error text-white">Закрыть</button>
          </div>
        </>
      )}
      {open && <div hidden={asking}><Loading leadId={leadId} onEdit={() => { edited.current = true; }} /></div>}
    </Sheet>
  );
}

function Loading({ leadId, onEdit }: { leadId: string; onEdit: () => void }) {
  const [draft, setDraft] = useState<BookingDraft | null>(null);
  const [error, setError] = useState('');
  const started = useRef(false);

  const load = useCallback(() => {
    call<BookingDraft>(urlOf(leadId), 'POST').then(setDraft, (err: Error) => setError(err.message));
  }, [leadId]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    load();
  }, [load]);

  if (draft) return <Fields leadId={leadId} draft={draft} onEdit={onEdit} />;
  if (!error) return <p role="status" className="py-6 text-sm text-neutral-600">ИИ заполняет форму…</p>;
  return (
    <div role="alert" className="py-4 text-sm text-error">
      {error}
      <button type="button" onClick={() => { setError(''); load(); }} className="block min-h-11 font-semibold text-primary-700">Повторить</button>
    </div>
  );
}

type Typed = Omit<BookingForm, 'start' | 'end' | 'requestId' | 'message'> & { date: string; from: string };

function Fields({ leadId, draft, onEdit }: { leadId: string; draft: BookingDraft; onEdit: () => void }) {
  const [typed, setTyped] = useState<Typed>(() => {
    const { name, phone, street, apt, city, state, zip, start, title, notes } = draft.form;
    return { name, phone, street, apt, city, state, zip, title, notes, date: start.slice(0, 10), from: start.slice(11) };
  });
  // Null until the owner changes it: then it follows the start.
  const [ownTo, setOwnTo] = useState<string | null>(null);
  const [ownMessage, setOwnMessage] = useState<string | null>(null);
  /** Null until it's clear which request this is. */
  const [requestId, setRequestId] = useState(() => {
    const chosen = draft.form.requestId;
    return chosen || draft.requests.length === 0 ? chosen : null;
  });
  /** Fields the owner has left. Only their errors are shown. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());

  const start = typed.date && typed.from ? `${typed.date}T${typed.from}` : '';
  const usualEnd = endFrom(start, draft.duration);
  const to = ownTo ?? usualEnd.slice(11);
  const end = ownTo === null ? usualEnd : endOn(start, ownTo);
  const { date, from, ...texts } = typed;
  const written = confirmation(firstNameOf(typed.name), start);
  const form: BookingForm = { ...texts, start, end, requestId: requestId ?? '', message: ownMessage ?? written.en };

  const problems = bookingErrors(form);
  const errors: Record<string, string | false | undefined> = {
    ...problems,
    date: !date && 'Укажите дату',
    from: from ? date && problems.start && 'Такого времени в этот день нет' : 'Укажите время начала',
    to: to ? !problems.start && problems.end : 'Укажите время конца',
    requestId: requestId === null && 'Выберите заявку или нового клиента',
  };

  // The time is checked again once typing stops. An answer to an earlier version is dropped.
  const canCheck = !problems.start && !problems.end;
  const toCheck = JSON.stringify([start, end, form.street, form.city, form.state, form.zip]);
  const [checked, setChecked] = useState({ what: toCheck, warning: draft.warning });
  const checking = canCheck && checked.what !== toCheck;
  const latest = useRef(form);
  useEffect(() => { latest.current = form; });
  useEffect(() => {
    if (!checking) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const { warning } = await call<{ warning: string }>(urlOf(leadId), 'POST', { form: latest.current })
        .catch(() => ({ warning: NOT_CHECKED }));
      if (!stale) setChecked({ what: toCheck, warning });
    }, CHECK_AFTER);
    return () => { stale = true; clearTimeout(timer); };
  }, [checking, toCheck, leadId]);

  /** What every field has in common. */
  const field = (name: string) => {
    const wrong = left.has(name) && Boolean(errors[name]);
    return {
      onBlur: () => setLeft((all) => new Set(all).add(name)),
      'aria-invalid': wrong || undefined, 'aria-describedby': wrong ? `booking-${name}-error` : undefined,
      className: `${INPUT} ${wrong ? 'border-error' : 'border-neutral-300'}`,
    };
  };
  const error = (name: string) => left.has(name) && errors[name] && (
    <p id={`booking-${name}-error`} role="alert" className="mt-1 text-sm text-error">{errors[name]}</p>
  );
  const text = (name: keyof Typed) => ({
    ...field(name), value: typed[name], autoComplete: 'off',
    maxLength: name === 'date' || name === 'from' ? undefined : LIMITS[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const { value } = e.target;
      onEdit();
      setTyped((t) => ({ ...t, [name]: value }));
    },
  });

  return (
    <form noValidate onSubmit={(e) => e.preventDefault()} className="space-y-3 pt-1">
      {draft.problems.map((p) => <p key={p} role="alert" className="text-sm font-medium text-error">{p}</p>)}

      <div><label className={LABEL}>Клиент<input required {...text('name')} /></label>{error('name')}</div>
      <div><label className={LABEL}>Телефон<input type="tel" {...text('phone')} /></label>{error('phone')}</div>
      <fieldset className="space-y-3">
        <legend className="font-semibold">Адрес</legend>
        <div><label className={LABEL}>Улица и дом<input required {...text('street')} /></label>{error('street')}</div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={LABEL}>Квартира<input {...text('apt')} /></label></div>
          <div><label className={LABEL}>Город<input required {...text('city')} /></label>{error('city')}</div>
          <div><label className={LABEL}>Штат<input required {...text('state')} /></label>{error('state')}</div>
          <div><label className={LABEL}>Индекс<input required inputMode="numeric" {...text('zip')} /></label>{error('zip')}</div>
        </div>
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="font-semibold">Когда</legend>
        <div><label className={LABEL}>Дата<input type="date" required {...text('date')} /></label>{error('date')}</div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={LABEL}>Начало<input type="time" required {...text('from')} /></label>{error('from')}</div>
          <div>
            <label className={LABEL}>
              Конец<input type="time" required {...field('to')} value={to} onChange={(e) => { onEdit(); setOwnTo(e.target.value); }} />
            </label>
            {error('to')}
          </div>
        </div>
        {!problems.end && end.slice(0, 10) !== date && <p className="text-sm text-neutral-600">Закончится на следующий день.</p>}
        {/* Always here: a screen reader announces only what changes inside. */}
        <p role="status" className={`text-sm font-medium ${checking ? 'text-neutral-600' : 'text-error'}`}>
          {checking ? 'Проверяю расписание…' : canCheck && checked.warning}
        </p>
      </fieldset>
      <div><label className={LABEL}>Работа<input {...text('title')} /></label></div>
      <div><label className={LABEL}>Заметки<textarea rows={3} {...text('notes')} /></label></div>
      <div>
        <label className={LABEL}>
          Заявка
          <select {...field('requestId')} value={requestId ?? '?'} onChange={(e) => { onEdit(); setRequestId(e.target.value); }}>
            {requestId === null && <option value="?" disabled>Выберите</option>}
            <option value="">Новый клиент</option>
            {draft.requests.map((r) => (
              <option key={r.id} value={r.id}>{[r.name || 'Без имени', when(r.createdAt), r.title].filter(Boolean).join(' · ')}</option>
            ))}
          </select>
        </label>
        {error('requestId')}
      </div>
      <div>
        <label className={LABEL}>
          Сообщение клиенту
          <textarea
            rows={3} {...field('message')} maxLength={LIMITS.message} value={form.message}
            placeholder={ownMessage === null ? 'Появится, когда укажете дату и время' : ''}
            onChange={(e) => { onEdit(); setOwnMessage(e.target.value); }}
          />
        </label>
        {ownMessage === null && written.ru && <p className="mt-2 border-l-3 border-primary-600 pl-3 text-sm text-neutral-600"><b className="block text-[13px] text-primary-700">По-русски</b>{written.ru}</p>}
        {ownMessage !== null && !ownMessage.trim() && <p className="mt-1 text-sm text-neutral-600">Пустое сообщение не отправится.</p>}
      </div>
      <button disabled aria-describedby="booking-soon" className="btn btn-md w-full bg-primary-700 text-white disabled:opacity-50">Запланировать и подтвердить</button>
      <p id="booking-soon" className="text-sm text-neutral-600">Запись в Jobber появится в следующем обновлении.</p>
    </form>
  );
}
