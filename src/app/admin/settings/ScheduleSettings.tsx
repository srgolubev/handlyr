'use client';

import { useState } from 'react';
import type { Schedule } from '@/lib/admin/schedule';
import { call } from '../api';

const HOURS = [
  { key: 'early', label: 'Понедельник–среда' },
  { key: 'nearby', label: 'Понедельник–среда, клиент рядом с Forest Hills' },
  { key: 'late', label: 'Четверг–воскресенье' },
] as const;

const NUMBERS = [
  { key: 'parking', label: 'На парковку к каждой дороге, минут', min: 0, max: 1440 },
  { key: 'unknownTravel', label: 'Дорога, если её не удалось посчитать, минут', min: 0, max: 1440 },
  { key: 'duration', label: 'Длина нового визита, минут', min: 30, max: 720 },
  { key: 'notice', label: 'Ближайшее предложение: не раньше чем через, минут', min: 0, max: 1440 },
  { key: 'horizonDays', label: 'Самое дальнее предложение: через, дней', min: 1, max: 60 },
] as const;

const INPUT = 'mt-1 min-h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base text-text-dark';

const clock = (minutes: number) => [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, '0')).join(':');
// An empty field becomes NaN, which the server rejects instead of reading it as zero.
const minutesOf = (time: string) => (time ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) : NaN);
const numberOf = (text: string) => (text.trim() ? Number(text) : NaN);

/** The form's fields as typed. */
function fieldsOf(s: Schedule) {
  const fields: Record<string, string> = { nearbyZips: s.nearbyZips.join(', '), autoOffers: s.autoOffers ? 'on' : '' };
  for (const { key } of HOURS) {
    fields[`${key}-from`] = clock(s[key].from);
    fields[`${key}-to`] = clock(s[key].to);
  }
  for (const { key } of NUMBERS) fields[key] = String(s[key]);
  return fields;
}

const scheduleOf = (f: Record<string, string>) => ({
  ...Object.fromEntries(HOURS.map(({ key }) => [key, { from: minutesOf(f[`${key}-from`]), to: minutesOf(f[`${key}-to`]) }])),
  ...Object.fromEntries(NUMBERS.map(({ key }) => [key, numberOf(f[key])])),
  nearbyZips: f.nearbyZips.split(/[\s,;]+/).filter(Boolean),
  autoOffers: f.autoOffers === 'on',
});

/** Working hours and the other limits for offered visit times, one set for both businesses. */
export default function ScheduleSettings({ initial }: { initial: Schedule }) {
  const [saved, setSaved] = useState(() => fieldsOf(initial));
  const [fields, setFields] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const changed = Object.keys(saved).some((k) => saved[k] !== fields[k]);

  function edit(name: string, value: string) {
    setFields({ ...fields, [name]: value });
    setNote('');
  }

  const input = (name: string) => ({
    id: `schedule-${name}`, value: fields[name], disabled: busy, className: INPUT,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => edit(name, e.target.value),
  });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNote('');
    try {
      const { saved: next } = await call<{ saved: Schedule }>('/api/admin/schedule', 'PUT', { schedule: scheduleOf(fields) });
      setSaved(fieldsOf(next));
      setFields(fieldsOf(next));
      setNote('Сохранено.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="schedule-title" className="card mt-4 p-4">
      <h2 id="schedule-title" className="font-heading text-lg font-bold">Когда предлагать визиты</h2>
      <p className="mt-1 text-sm text-neutral-600">Общее для обоих бизнесов. Время нью-йоркское. Визит должен целиком помещаться в рабочие часы.</p>
      <form onSubmit={save}>
        <label className="mt-4 flex min-h-11 items-center gap-3 font-semibold">
          <input
            type="checkbox" role="switch" aria-describedby="schedule-auto-hint" checked={fields.autoOffers === 'on'} disabled={busy}
            onChange={(e) => edit('autoOffers', e.target.checked ? 'on' : '')} className="size-5 shrink-0"
          />
          Предлагать время в автоответах
        </label>
        <p id="schedule-auto-hint" className="text-sm text-neutral-600">Пока выключено, время предлагается только в черновиках и пробном режиме.</p>
        {HOURS.map(({ key, label }) => (
          <fieldset key={key} className="mt-4">
            <legend className="font-semibold">{label}</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <label className="min-w-0 text-sm text-neutral-600">Начало<input type="time" required {...input(`${key}-from`)} /></label>
              <label className="min-w-0 text-sm text-neutral-600">Конец работы<input type="time" required {...input(`${key}-to`)} /></label>
            </div>
          </fieldset>
        ))}
        <div className="mt-4">
          <label htmlFor="schedule-nearbyZips" className="font-semibold">ZIP-коды рядом с Forest Hills</label>
          <p id="schedule-zips-hint" className="text-sm text-neutral-600">Через запятую.</p>
          <input type="text" inputMode="numeric" aria-describedby="schedule-zips-hint" {...input('nearbyZips')} />
        </div>
        {NUMBERS.map(({ key, label, min, max }) => (
          <div key={key} className="mt-4">
            <label htmlFor={`schedule-${key}`} className="font-semibold">{label}</label>
            <input type="number" inputMode="numeric" required min={min} max={max} step={1} {...input(key)} />
          </div>
        ))}
        <button disabled={busy || !changed} className="btn btn-md btn-secondary mt-4 w-full disabled:opacity-50">
          {busy ? 'Сохраняю…' : changed ? 'Сохранить' : 'Изменений нет'}
        </button>
        {note && <p role="status" className="mt-2 text-center text-sm text-neutral-600">{note}</p>}
        {error && <p role="alert" className="mt-2 text-center text-sm text-error">{error}</p>}
      </form>
    </section>
  );
}
