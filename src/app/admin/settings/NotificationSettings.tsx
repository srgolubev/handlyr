'use client';

import { useEffect, useState } from 'react';
import { loadState, sendTest, support, turnOff, turnOffOthers, turnOn, type PushState } from '../push';

const LINK = 'inline-flex min-h-11 items-center text-sm font-semibold text-primary-700 disabled:opacity-50';

/** Notifications are switched on for each phone and computer apart. */
export default function NotificationSettings() {
  const [state, setState] = useState<PushState | null>(null);
  /** Known only in the browser. */
  const [can, setCan] = useState<ReturnType<typeof support> | 'denied' | ''>('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function run(action: () => Promise<PushState | null>, done = '') {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const next = await action();
      if (next) setState(next);
      setMessage(done);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      if (support() === 'yes' && Notification.permission === 'denied') setCan('denied');
    }
  }

  useEffect(() => {
    // After the first paint: the server doesn't know the device.
    const start = setTimeout(() => {
      setCan(support());
      run(loadState);
    });
    return () => clearTimeout(start);
  }, []);

  return (
    <section aria-labelledby="push-title" className="card mb-6 p-4">
      <h2 id="push-title" className="font-heading text-lg font-bold">Уведомления</h2>
      <p className="mt-1 text-sm text-neutral-600">О новой заявке, сообщении клиента и когда ИИ передаёт чат вам. Включаются на каждом телефоне и компьютере отдельно.</p>
      {can === 'install' && (
        <p className="mt-3 text-sm">На iPhone уведомления приходят только в приложение с экрана «Домой». Откройте «Чаты Handlyr» с экрана «Домой» и включите их там. Если значка ещё нет, нажмите в Safari «Поделиться», потом «На экран «Домой»».</p>
      )}
      {can === 'no' && <p className="mt-3 text-sm">Этот браузер не умеет показывать уведомления.</p>}
      {can === 'denied' && <p className="mt-3 text-sm">Уведомления запрещены в настройках телефона или браузера. Разрешите их там для «Чаты Handlyr» и откройте эту страницу снова.</p>}
      {can === 'yes' && state && (state.on ? (
        <div className="mt-2">
          <p className="text-sm font-semibold">На этом устройстве включены</p>
          <div className="flex flex-wrap gap-x-5">
            <button type="button" disabled={busy} onClick={() => run(sendTest, 'Отправлено. Уведомление придёт через несколько секунд.')} className={LINK}>Прислать пробное</button>
            <button type="button" disabled={busy} onClick={() => run(async () => { await turnOff(); return loadState(); })} className={LINK}>Выключить</button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => run(() => turnOn(state.publicKey))} className="btn btn-md btn-secondary mt-3 disabled:opacity-50">Включить на этом устройстве</button>
      ))}
      {state && state.others.length > 0 && (
        <div className="mt-2 border-t border-neutral-200 pt-2">
          <p className="text-sm text-neutral-600">Ещё включены: {state.others.join('; ')}</p>
          <button type="button" disabled={busy} onClick={() => run(turnOffOthers)} className={LINK}>Выключить на остальных</button>
        </div>
      )}
      <div role="status">{message && <p className="mt-2 text-sm">{message}</p>}</div>
      {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}
    </section>
  );
}
