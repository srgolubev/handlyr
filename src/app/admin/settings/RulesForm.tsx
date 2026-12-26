'use client';

import { useEffect, useState } from 'react';
import { isReady, PROFILES, RULE_FIELDS, RULE_MAX, type ProfileId, type Rules, type SavedRules, type Settings } from '@/lib/admin/rules';
import type { Schedule } from '@/lib/admin/schedule';
import type { Theme } from '@/lib/admin/theme';
import { call } from '../api';
import AutoSettings, { type JournalLine } from './AutoSettings';
import AiSettings, { modelName, type Ai } from './AiSettings';
import TryOut from './TryOut';
import JobberSettings, { type Jobber } from './JobberSettings';
import ScheduleSettings from './ScheduleSettings';
import NotificationSettings from './NotificationSettings';
import ThemeSettings from './ThemeSettings';

const FIELDS: Record<keyof Rules, { label: string; hint: string; rows: string }> = {
  how: { label: 'Как отвечать клиентам', hint: 'От чьего имени, каким тоном, что спрашивать, чего не писать.', rows: 'min-h-48' },
  prices: { label: 'Цены', hint: 'ИИ называет только то, что написано здесь.', rows: 'min-h-28' },
  notOffered: { label: 'Что не делаем', hint: 'Через запятую или с новой строки.', rows: 'min-h-20' },
  decline: { label: 'Как отказать', hint: 'Что ответить, если просят то, чего вы не делаете.', rows: 'min-h-20' },
  facts: { label: 'Факты о бизнесе', hint: 'Опыт, район, лицензия, страховка. Чего здесь нет, ИИ не утверждает.', rows: 'min-h-20' },
};

const same = (a: Rules, b: Rules) => RULE_FIELDS.every((f) => a[f].trim() === b[f].trim());

export default function RulesForm({ initial, first, initialAi, journal, working, jobber, schedule, theme }: { initial: Settings; first: ProfileId; initialAi: Pick<Ai, 'choice' | 'chatgpt'>; journal: Record<ProfileId, JournalLine[]>; working: boolean; jobber: Jobber; schedule: Schedule; theme: Theme }) {
  const [saved, setSaved] = useState(initial);
  const [profile, setProfile] = useState<ProfileId>(first);
  // Kept per business, so switching doesn't lose what was typed.
  const [edits, setEdits] = useState<Record<ProfileId, Rules>>({ handlyr: initial.handlyr.current, computer: initial.computer.current });
  const [ai, setAi] = useState<Ai>({ ...initialAi, models: [], error: '' });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [trialError, setTrialError] = useState('');

  const rules = edits[profile];
  const { current, previous, trial = false, autoSince } = saved[profile];
  const changed = !same(rules, current);
  const unsaved = PROFILES.some((p) => !same(edits[p.id], saved[p.id].current));

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  // The list depends on the ChatGPT plan, so it is asked for after every sign-in.
  const { connected } = ai.chatgpt;
  useEffect(() => {
    if (!connected) return;
    let gone = false;
    const got = (part: Partial<Ai>) => { if (!gone) setAi((now) => ({ ...now, ...part })); };
    fetch('/api/admin/ai').then(async (res) => {
      const body = await res.json().catch(() => ({}));
      got(res.ok ? { models: body.models, error: '' } : { error: body.error || 'Не удалось загрузить модели ChatGPT' });
    }, () => got({ error: 'Не удалось загрузить модели ChatGPT' }));
    return () => { gone = true; };
  }, [connected]);

  function edit(next: Rules) {
    setEdits({ ...edits, [profile]: next });
    setNote('');
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNote('');
    try {
      const { saved: next } = await call<{ saved: SavedRules }>('/api/admin/settings', 'PUT', { profile, rules });
      setSaved((s) => ({ ...s, [profile]: next }));
      setNote('Сохранено. Новые черновики пойдут по этим правилам.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function switchTrial() {
    setBusy(true);
    setTrialError('');
    try {
      const { saved: next } = await call<{ saved: SavedRules }>('/api/admin/settings', 'PATCH', { profile, trial: !trial });
      setSaved((s) => ({ ...s, [profile]: next }));
    } catch (err) {
      setTrialError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
    <NotificationSettings />
    <ThemeSettings theme={theme} />
    <form onSubmit={save}>
      <h1 className="font-heading text-2xl font-extrabold text-primary-800">Настройки ответов</h1>
      <p className="mt-2 text-sm text-neutral-600">По этим правилам ИИ пишет черновики. Можно писать по-русски: клиенту он всё равно ответит по-английски.</p>
      <p className="mt-1 text-sm text-neutral-600">Отвечает {modelName(ai.choice.replies, ai.models)}. <a href="#ai" className="text-primary-700 underline underline-offset-4">Выбрать модель</a></p>
      <div role="group" aria-label="Бизнес" className="mt-4 flex flex-wrap gap-2">
        {PROFILES.map((p) => (
          <button
            key={p.id} type="button" aria-pressed={p.id === profile} disabled={busy}
            onClick={() => { setProfile(p.id); setNote(''); setError(''); setTrialError(''); }}
            className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${
              p.id === profile ? 'border-primary-800 bg-primary-800 text-white' : 'border-neutral-300 bg-white text-neutral-600'
            }`}
          >
            {p.name}
          </button>
        ))}
      </div>
      {!isReady(current) && (
        <p className="mt-4 rounded-xl bg-primary-100 p-3 text-sm">Пока поле «Как отвечать клиентам» пустое, ИИ для этого бизнеса не пишет.</p>
      )}
      {RULE_FIELDS.map((f) => (
        <div key={f} className="mt-5">
          <label htmlFor={`rule-${f}`} className="font-semibold">{FIELDS[f].label}</label>
          <p id={`hint-${f}`} className="text-sm text-neutral-600">{FIELDS[f].hint}</p>
          <textarea
            id={`rule-${f}`} aria-describedby={`hint-${f}`} value={rules[f]} maxLength={RULE_MAX} disabled={busy}
            onChange={(e) => edit({ ...rules, [f]: e.target.value })}
            className={`field-sizing-content mt-1.5 max-h-[60svh] w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base ${FIELDS[f].rows}`}
          />
        </div>
      ))}
      <button disabled={busy || !changed} className="btn btn-md btn-secondary mt-5 w-full disabled:opacity-50">
        {busy ? 'Сохраняю…' : changed ? 'Сохранить' : 'Изменений нет'}
      </button>
      {previous && !same(previous, rules) && (
        <button type="button" disabled={busy} onClick={() => { edit(previous); setNote('Это прошлая версия. Чтобы она заработала, нажмите «Сохранить».'); }} className="mt-2 min-h-11 w-full text-sm font-medium text-primary-700">
          Вернуть прошлую версию
        </button>
      )}
      {note && <p role="status" className="mt-2 text-center text-sm text-neutral-600">{note}</p>}
      {error && <p role="alert" className="mt-2 text-center text-sm text-error">{error}</p>}
    </form>
    <TryOut key={profile} rules={rules} chosen={ai.choice.replies} models={ai.models} />
    <section aria-labelledby="trial-title" className="card mt-4 p-4">
      <h2 id="trial-title" className="font-heading text-lg font-bold">Пробный режим: {trial ? 'включён' : 'выключен'}</h2>
      <p className="mt-1 text-sm text-neutral-600">На каждую новую заявку ИИ напишет первый ответ и сохранит его в чате. Клиенту он не отправляется. Так можно сравнить его с тем, что ответили на самом деле.</p>
      <button type="button" disabled={busy || (!trial && !isReady(current))} onClick={switchTrial} className="btn btn-md btn-outline-dark mt-3 w-full disabled:opacity-50">
        {trial ? 'Выключить' : 'Включить'}
      </button>
      {!trial && !isReady(current) && <p className="mt-2 text-sm text-neutral-600">Сначала заполните и сохраните поле «Как отвечать клиентам».</p>}
      {trial && autoSince && <p className="mt-2 text-sm text-neutral-600">Пока включены автоответы, пробный режим не работает.</p>}
      {trialError && <p role="alert" className="mt-2 text-sm text-error">{trialError}</p>}
    </section>
    <AutoSettings
      key={`auto-${profile}`} profile={profile} saved={saved[profile]} ready={isReady(current)} working={working} journal={journal[profile]}
      onSaved={(next) => setSaved((s) => ({ ...s, [profile]: next }))}
    />
    <ScheduleSettings initial={schedule} />
    <JobberSettings {...jobber} />
    <AiSettings ai={ai} onChange={(part) => setAi((now) => ({ ...now, ...part }))} />
    </div>
  );
}
