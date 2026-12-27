'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Booked } from '@/lib/admin/booking';
import type { BookingDraft } from '@/lib/admin/bookingDraft';
import {
  addressNote, bookingErrors, confirmation, endFrom, endOn, fixedFields, followVisit, hasToPick, isFixed, isPast, LIMITS, mayHavePassed,
  parseBooking, refill, replacesRelay, saidWith, typedFields, type About, type BookingForm, type Choice, type JobberClient, type Said,
} from '@/lib/admin/bookingForm';
import { isBookable, lastFromCustomer, type Lead } from '@/lib/admin/leads';
import { placeLine, samePlace } from '@/lib/admin/place';
import { lineFrom, MAX_LINES, money, priceOf, quantityOf, totalOf, type Line, type Service } from '@/lib/admin/services';
import { call } from '../api';
import Sheet from '../Sheet';
import { when } from './format';

const INPUT = 'mt-1 block min-h-11 w-full min-w-0 rounded-xl border px-3 py-2 text-base text-text-dark';
const LABEL = 'block min-w-0 text-sm text-neutral-600';
const CHECK_AFTER = 700;
const NOT_CHECKED = 'Не удалось проверить расписание Jobber.';

/** Tells apart clients with the same name. */
const lastDigits = ([phone = '']: string[]) => phone && `…${phone.replace(/\D/g, '').slice(-4)}`;

/** A client in the list: the name, address and phone tell namesakes apart. */
const clientLine = ({ name, places, phones, more }: JobberClient) => {
  const others = places.length > 1 || more ? ' и другие' : '';
  return [name, lastDigits(phones), places[0] && `${placeLine(places[0])}${others}`].filter(Boolean).join(' · ');
};

const urlOf = (leadId: string) => `/api/admin/leads/${leadId}/booking/draft`;

/** `seen` is the warning about the time that the owner has read, `read` the customer's last message when the form was opened, `said` what the chat said. */
export type OnBook = (id: string, form: BookingForm, seen: string, read: string, said?: Said) => Promise<Booked>;

/** The form for scheduling a lead in Jobber. Closing it asks first when something was changed. */
export default function BookingSheet({ lead, open, onBook, onClose }: { lead: Lead; open: boolean; onBook: OnBook; onClose: () => void }) {
  const [asking, setAsking] = useState(false);
  const edited = useRef(false);
  const saving = useRef(false);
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
    if (!open || saving.current) return;
    if (asking) return setAsking(false);
    if (!edited.current) return leave();
    place.current = document.activeElement;
    setAsking(true);
  }

  /** Ends with the sheet closed, or with what the form has to show. */
  async function book(form: BookingForm, seen: string, read: string, said?: Said): Promise<Booked> {
    saving.current = true;
    try {
      const result = await onBook(lead.id, form, seen, read, said);
      if (JSON.stringify(result.lead.booking?.form) === JSON.stringify(parseBooking(form, lead.booking))) edited.current = false;
      if (result.lead.booking?.visitId && !isBookable(result.lead)) leave();
      return result;
    } finally {
      saving.current = false;
    }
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
      {open && <div hidden={asking}><Loading lead={lead} onBook={book} onEdit={() => { edited.current = true; }} /></div>}
    </Sheet>
  );
}

interface Inside {
  lead: Lead;
  onBook: (form: BookingForm, seen: string, read: string, said?: Said) => Promise<Booked>;
  onEdit: () => void;
}

function Loading({ lead, onBook, onEdit }: Inside) {
  const [draft, setDraft] = useState<BookingDraft | null>(null);
  const [error, setError] = useState('');
  const started = useRef(false);
  // As the chat stood when the form was opened: later messages show up behind it unread.
  const [read] = useState(() => lastFromCustomer(lead));

  const load = useCallback(() => {
    call<BookingDraft>(urlOf(lead.id), 'POST').then(setDraft, (err: Error) => setError(err.message));
  }, [lead.id]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    load();
  }, [load]);

  if (draft) return <Fields lead={lead} draft={draft} onBook={(form, seen, said) => onBook(form, seen, read, said)} onEdit={onEdit} />;
  if (!error) return <p role="status" className="py-6 text-sm text-neutral-600">{lead.booking ? 'Открываю форму…' : 'ИИ заполняет форму…'}</p>;
  return (
    <div role="alert" className="py-4 text-sm text-error">
      {error}
      <button type="button" onClick={() => { setError(''); load(); }} className="block min-h-11 font-semibold text-primary-700">Повторить</button>
    </div>
  );
}

const CHANGED = { time: 'Время изменилось', address: 'Адрес изменился', phone: 'Телефон изменился' };

type Typed = Omit<BookingForm, 'start' | 'end' | 'message' | 'lines' | keyof Choice> & { date: string; from: string };

interface FieldsProps extends Omit<Inside, 'onBook'> {
  draft: BookingDraft;
  onBook: (form: BookingForm, seen: string, said?: Said) => Promise<Booked>;
}

function Fields({ lead, draft, onBook, onEdit }: FieldsProps) {
  const [typed, setTyped] = useState<Typed>(() => {
    const { name, phone, street, apt, city, state, zip, start, title, notes } = draft.form;
    return { name, phone, street, apt, city, state, zip, title, notes, date: start.slice(0, 10), from: start.slice(11) };
  });
  const [lines, setLines] = useState(draft.form.lines);
  // Null until the owner changes it: then it follows the start.
  const [ownTo, setOwnTo] = useState(() => {
    const { start, end } = draft.form;
    return end === endFrom(start, draft.duration) ? null : end.slice(11);
  });
  // Null while it's the generated one. `about` is what its text was last right for.
  const [own, setOwn] = useState<{ text: string; about: About } | null>(() => {
    const { message } = draft.form;
    return message === confirmation(draft.form).en ? null : { text: message, about: draft.form };
  });
  const [choice, setChoice] = useState<Choice>({ requestId: draft.form.requestId, clientId: draft.form.clientId });
  const { requestId, clientId } = choice;
  const card = draft.requests.find((r) => r.id === requestId) ?? draft.clients.find((c) => c.id === clientId);
  /** Fields the owner has typed in. Choosing another client leaves them alone. */
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set());
  /** Fields the owner has left. Only their errors are shown. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  /** The answer to the last press. With `what` it's about that time only. */
  const [note, setNote] = useState({ text: '', what: '' });
  const button = useRef<HTMLButtonElement>(null);
  const still = fixedFields(lead.booking, choice);
  const isStill = (name: string) => (still as readonly string[]).includes({ date: 'start', from: 'start', to: 'end' }[name] ?? name);

  const start = typed.date && typed.from ? `${typed.date}T${typed.from}` : '';
  const usualEnd = endFrom(start, draft.duration);
  const to = ownTo ?? usualEnd.slice(11);
  const end = ownTo === null ? usualEnd : endOn(start, ownTo);
  const { date, from, ...texts } = typed;
  const about: About = { ...texts, start };
  const written = confirmation(about);
  const followed = own && followVisit(own.text, own.about, about);
  const form: BookingForm = { ...texts, lines, start, end, ...choice, message: followed ? followed.text : written.en };

  const problems = bookingErrors(form, lead.booking);
  if (own?.text.trim() && followed?.changed && !problems.start) {
    problems.message = `${CHANGED[followed.changed]}. Проверьте сообщение клиенту.`;
  }
  const tooLate = isPast(date) && !mayHavePassed(start, lead.booking);
  const errors: Record<string, string | false | undefined> = {
    ...problems,
    date: date ? tooLate && 'Эта дата уже прошла.' : 'Укажите дату',
    from: from ? date && !tooLate && problems.start && 'Такого времени в этот день нет' : 'Укажите время начала',
    to: to ? !problems.start && problems.end : 'Укажите время конца',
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
      const { warning } = await call<{ warning: string }>(urlOf(lead.id), 'POST', { form: latest.current })
        .catch(() => ({ warning: NOT_CHECKED }));
      if (!stale) setChecked({ what: toCheck, warning });
    }, CHECK_AFTER);
    return () => { stale = true; clearTimeout(timer); };
  }, [checking, toCheck, lead.id]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const box = e.currentTarget;
    if (Object.keys(problems).length) {
      flushSync(() => setLeft(new Set(Object.keys(errors))));
      return box.querySelector<HTMLElement>('[aria-invalid]')?.focus();
    }
    setSaving(true);
    setNote({ text: '', what: '' });
    let answer = { text: '', what: '' };
    try {
      const { warning, problem } = await onBook(form, checking ? '' : checked.warning, saidWith(draft.said, form, mine));
      if (warning) {
        setChecked({ what: toCheck, warning });
        answer = { text: `${warning.replace(/\.$/, '')}. Визит пока не записан. Нажмите ещё раз, чтобы записать всё равно.`, what: toCheck };
      } else answer = { text: problem ?? '', what: '' };
    } catch (err) {
      answer = { text: (err as Error).message, what: '' };
    }
    flushSync(() => { setNote(answer); setSaving(false); });
    button.current?.focus();
  }

  /** What every field has in common. `hint` is the id of a line about it. */
  const field = (name: string, hint?: string | false) => {
    const wrong = left.has(name) && Boolean(errors[name]);
    return {
      onBlur: () => setLeft((all) => new Set(all).add(name)),
      'aria-invalid': wrong || undefined, 'aria-describedby': [wrong && `booking-${name}-error`, hint].filter(Boolean).join(' ') || undefined,
      className: `${INPUT} ${isStill(name) ? 'bg-neutral-100' : 'bg-white'} ${wrong ? 'border-error' : 'border-neutral-300'}`,
    };
  };
  const error = (name: string) => left.has(name) && errors[name] && (
    <p id={`booking-${name}-error`} role="alert" className="mt-1 text-sm text-error">{errors[name]}</p>
  );
  const text = (name: keyof Typed, hint?: string | false) => ({
    ...field(name, hint), value: typed[name], autoComplete: 'off', readOnly: isStill(name),
    maxLength: name === 'date' || name === 'from' ? undefined : LIMITS[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const { value } = e.target;
      onEdit();
      setTyped((t) => ({ ...t, [name]: value }));
      setMine((all) => new Set(all).add(name));
    },
  });

  /** The value is "request:id" or "client:id", empty for a new client. */
  function choose(value: string) {
    const [kind, id] = [value.split(':', 1)[0], value.slice(value.indexOf(':') + 1)];
    const next: Choice = { requestId: kind === 'request' ? id : '', clientId: kind === 'client' ? id : '' };
    const nextCard = draft.requests.find((r) => r.id === next.requestId) ?? draft.clients.find((c) => c.id === next.clientId);
    const { phone, street, apt, city, state, zip } = typed;
    const shown = { phone, street, apt, city, state, zip };
    const kept = typedFields(mine, shown);
    onEdit();
    setChoice(next);
    setMine(kept);
    setTyped({ ...typed, ...refill(draft, shown, kept, next, nextCard) });
  }
  const chosen = requestId === null ? '?' : requestId ? `request:${requestId}` : clientId && `client:${clientId}`;

  function pickPlace(place: JobberClient['places'][number]) {
    onEdit();
    setTyped({ ...typed, ...place });
    setMine(new Set([...mine].filter((name) => !(name in place))));
  }
  const noteOnAddress = !isStill('street') && addressNote(typed, card, draft.said !== null && !draft.said.street && !mine.has('street'));
  const hasNamesake = draft.namesake && requestId === draft.form.requestId;
  const phoneHint = draft.said?.chatRead && !draft.said.phone && !typed.phone.trim() ? 'Клиент не написал номер.'
    : !isStill('phone') && replacesRelay(card, typed.phone, lead.phone) ? 'В карточке Jobber номер Thumbtack заменю на этот.' : '';

  return (
    <form noValidate onSubmit={submit} className="pt-1">
      <fieldset disabled={saving} className="min-w-0 space-y-3">
        {draft.problems.map((p) => <p key={p} role="alert" className="text-sm font-medium text-error">{p}</p>)}

        {still.length > 0 && (
          <p className="text-sm text-neutral-600">
            {lead.booking?.visitId ? 'Визит уже в Jobber. Осталось отметить заявку и подтвердить визит клиенту.'
              : isFixed(lead.booking) ? 'Клиент, адрес и работа уже отправлены в Jobber. Если нужно, поменяйте их там.'
                : 'Клиент уже отправлен в Jobber. Имя и телефон можно поменять только там.'}
          </p>
        )}
        <div><label className={LABEL}>Клиент<input required {...text('name')} /></label>{error('name')}</div>
        <div>
          <label className={LABEL}>
            Клиент в Jobber
            <select required disabled={isStill('requestId')} {...field('requestId', hasNamesake && 'booking-namesake')} value={chosen} onChange={(e) => choose(e.target.value)}>
              {requestId === null && <option value="?" disabled>Выберите</option>}
              {(requestId || clientId) && !card && <option value={chosen}>Выбранный раньше</option>}
              {draft.requests.map((r) => (
                <option key={r.id} value={`request:${r.id}`}>{['Заявка', r.name || 'Без имени', lastDigits(r.phones), when(r.createdAt), r.title].filter(Boolean).join(' · ')}</option>
              ))}
              {draft.clients.map((c) => <option key={c.id} value={`client:${c.id}`}>{clientLine(c)}</option>)}
              <option value="">Новый клиент</option>
            </select>
          </label>
          {error('requestId')}
          <p id="booking-namesake" role="status" className="mt-1 text-sm font-medium text-error">
            {hasNamesake && 'В Jobber есть ещё клиент с таким именем. Проверьте, кого выбрать.'}
          </p>
        </div>
        <div>
          <label className={LABEL}>Телефон<input type="tel" {...text('phone', phoneHint !== '' && 'booking-phone-hint')} /></label>
          {error('phone')}
          <p id="booking-phone-hint" role="status" className="mt-1 text-sm text-neutral-600">{phoneHint}</p>
        </div>
        <fieldset className="space-y-3">
          <legend className="font-semibold">Адрес</legend>
          {card && !isStill('street') && hasToPick(draft.said, card) && (
            <label className={LABEL}>
              Адреса клиента в Jobber
              <select
                className={`${INPUT} border-neutral-300 bg-white`} value={card.places.findIndex((p) => samePlace(p, typed))}
                onChange={(e) => pickPlace(card.places[Number(e.target.value)])}
              >
                <option value={-1} disabled>Выберите</option>
                {card.places.map((p, i) => <option key={i} value={i}>{placeLine(p)}</option>)}
              </select>
            </label>
          )}
          <div><label className={LABEL}>Улица и дом<input required {...text('street')} /></label>{error('street')}</div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className={LABEL}>Квартира<input {...text('apt')} /></label></div>
            <div><label className={LABEL}>Город<input required {...text('city')} /></label>{error('city')}</div>
            <div><label className={LABEL}>Штат<input required {...text('state')} /></label>{error('state')}</div>
            <div><label className={LABEL}>Индекс<input required inputMode="numeric" {...text('zip')} /></label>{error('zip')}</div>
          </div>
          <p role="status" className="text-sm text-neutral-600">{noteOnAddress}</p>
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="font-semibold">Когда</legend>
          <div><label className={LABEL}>Дата<input type="date" required {...text('date')} /></label>{error('date')}</div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className={LABEL}>Начало<input type="time" required {...text('from')} /></label>{error('from')}</div>
            <div>
              <label className={LABEL}>
                Конец<input type="time" required readOnly={isStill('to')} {...field('to')} value={to} onChange={(e) => { onEdit(); setOwnTo(e.target.value); }} />
              </label>
              {error('to')}
            </div>
          </div>
          {draft.estimated && ownTo === null && end && <p className="text-sm text-neutral-600">Длительность примерная, оценка ИИ.</p>}
          {!problems.end && end.slice(0, 10) !== date && <p className="text-sm text-neutral-600">Закончится на следующий день.</p>}
          {/* Always here: a screen reader announces only what changes inside. */}
          <p role="status" className={`text-sm font-medium ${checking ? 'text-neutral-600' : 'text-error'}`}>
            {checking ? 'Проверяю расписание…' : canCheck && checked.warning}
          </p>
        </fieldset>
        <div><label className={LABEL}>Работа<input {...text('title')} /></label></div>
        <Services
          lines={lines} services={draft.services} noCatalog={draft.noCatalog} still={isStill('lines')} showErrors={left.has('lines')}
          onChange={(next) => { onEdit(); setLines(next); }} onLeave={() => setLeft((all) => new Set(all).add('lines'))}
        />
        {error('lines')}
        <div><label className={LABEL}>Заметки<textarea rows={3} {...text('notes')} /></label></div>
        <div>
          <label className={LABEL}>
            Сообщение клиенту
            <textarea
              rows={7} {...field('message')} maxLength={LIMITS.message} value={form.message}
              placeholder={own === null ? 'Появится, когда укажете дату и время' : ''}
              onChange={(e) => { onEdit(); setOwn({ text: e.target.value, about: own && problems.start ? own.about : about }); }}
            />
          </label>
          {error('message')}
          {left.has('message') && problems.message && (
            <button type="button" onClick={() => { onEdit(); setOwn({ text: form.message, about }); }} className="min-h-11 text-sm font-semibold text-primary-700">Сообщение верное</button>
          )}
          {own === null && written.ru && <p className="mt-2 border-l-3 border-primary-600 pl-3 text-sm text-neutral-600"><b className="block text-[13px] text-primary-700">По-русски</b><span className="whitespace-pre-line">{written.ru}</span></p>}
          {own !== null && !own.text.trim() && <p className="mt-1 text-sm text-neutral-600">Пустое сообщение не отправится.</p>}
        </div>
        <p role="alert" className="text-sm font-medium text-error">{(!note.what || note.what === toCheck) && note.text}</p>
        <button ref={button} className="btn btn-md w-full bg-primary-700 text-white disabled:opacity-50">
          {saving ? 'Записываю в Jobber…' : lead.booking ? 'Продолжить' : 'Запланировать и подтвердить'}
        </button>
      </fieldset>
    </form>
  );
}

interface ServicesProps {
  lines: Line[];
  services: Service[];
  noCatalog: boolean;
  still: boolean;
  showErrors: boolean;
  onChange: (lines: Line[]) => void;
  onLeave: () => void;
}

/** The lines of the job, added from Jobber's catalog. */
function Services({ lines, services, noCatalog, still, showErrors, onChange, onLeave }: ServicesProps) {
  const total = totalOf(lines);
  const change = (at: number, part: Partial<Line>) => onChange(lines.map((l, i) => (i === at ? { ...l, ...part } : l)));
  const number = (at: number, key: 'price' | 'quantity', label: string) => {
    const wrong = showErrors && (key === 'price' ? priceOf : quantityOf)(lines[at]) === null;
    return (
      <label className={LABEL}>
        {label}
        <input
          inputMode="decimal" autoComplete="off" maxLength={12} readOnly={still} value={lines[at][key]} onBlur={onLeave}
          aria-invalid={wrong || undefined} aria-label={`${label}, ${lines[at].name}`} aria-describedby={wrong ? 'booking-lines-error' : undefined}
          onChange={(e) => change(at, { [key]: e.target.value })}
          className={`${INPUT} ${still ? 'bg-neutral-100' : 'bg-white'} ${wrong ? 'border-error' : 'border-neutral-300'}`}
        />
      </label>
    );
  };
  return (
    <fieldset className="space-y-3">
      <legend className="font-semibold">Услуги</legend>
      {lines.map((line, i) => (
        <div key={i} className="rounded-xl border border-neutral-300 px-3 pb-3 pt-1">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <span lang="en" className="min-w-0 break-words font-medium">{line.name}</span>
            {!still && (
              <button type="button" aria-label={`Убрать ${line.name}`} onClick={() => onChange(lines.filter((_, at) => at !== i))} className="min-h-11 shrink-0 text-sm font-semibold text-primary-700">
                Убрать
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {number(i, 'price', 'Цена, $')}
            {number(i, 'quantity', 'Количество')}
          </div>
        </div>
      ))}
      {!still && lines.length < MAX_LINES && (
        <select
          aria-label="Добавить услугу" value="" className={`${INPUT} border-neutral-300 bg-white`}
          onChange={(e) => onChange([...lines, lineFrom(services[Number(e.target.value)], '1')])}
        >
          <option value="" disabled>Добавить услугу</option>
          {services.map((s, i) => <option key={i} value={i}>{`${s.name} · ${money(s.price)}`}</option>)}
        </select>
      )}
      <p role="status" className="text-sm text-neutral-600">
        {!lines.length ? 'Работа в Jobber будет без услуг и суммы.' : total !== null && `Итого ${money(total)}`}
      </p>
      {noCatalog && !still && <p className="text-sm text-neutral-600">Каталог Jobber не загрузился, доступна только обычная услуга.</p>}
    </fieldset>
  );
}
