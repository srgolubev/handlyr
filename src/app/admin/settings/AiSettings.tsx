'use client';

import { useState } from 'react';
import { AI_USES, CLAUDE_MODELS, type AiChoice, type AiModel, type AiUse } from '@/lib/admin/aiModels';
import type { ChatgptModel, ChatgptState } from '@/lib/admin/chatgpt';
import { call } from '../api';
import ModelSelect from './ModelSelect';

const USES: Record<AiUse, string> = { replies: 'Ответы клиентам', translations: 'Переводы' };
const LINK = 'inline-flex min-h-11 items-center text-sm font-medium text-primary-700 disabled:opacity-50';

export interface Ai { choice: AiChoice; chatgpt: ChatgptState; models: ChatgptModel[]; error: string }

/** Which model writes replies and translations, and the owner's ChatGPT sign-in. */
export default function AiSettings({ ai, onChange }: { ai: Ai; onChange: (part: Partial<Ai>) => void }) {
  const [address, setAddress] = useState('');
  const [started, setStarted] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const { choice, chatgpt, models } = ai;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNote('');
    setError('');
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const choose = (use: AiUse, model: AiModel) => run(async () => {
    onChange(await call<{ choice: AiChoice }>('/api/admin/ai', 'PUT', { use, model }));
    setNote('Сохранено');
  });

  const finish = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      onChange(await call<{ state: ChatgptState }>('/api/admin/ai/chatgpt', 'POST', { address }).then((r) => ({ chatgpt: r.state })));
      setAddress('');
      setStarted(false);
      setNote('ChatGPT подключён. Теперь его модели можно выбрать выше.');
    });
  };

  const leave = () => run(async () => {
    const { revoked, state, choice: next } = await call<{ revoked: boolean; state: ChatgptState; choice: AiChoice }>('/api/admin/ai/chatgpt', 'DELETE');
    onChange({ chatgpt: state, choice: next, models: [], error: '' });
    setLeaving(false);
    setNote(revoked ? 'ChatGPT отключён, работает Claude.' : 'ChatGPT отключён здесь, работает Claude. OpenAI это не подтвердил: отключите Handlyr ещё и в настройках ChatGPT.');
  });

  return (
    <section id="ai" aria-labelledby="ai-title" className="card mt-4 scroll-mt-4 p-4">
      <h2 id="ai-title" className="font-heading text-lg font-bold">Какой ИИ работает</h2>
      <p className="mt-1 text-sm text-neutral-600">Для обоих бизнесов. У Claude указана цена за миллион токенов на входе и на выходе.</p>
      {AI_USES.map((use) => (
        <ModelSelect key={use} id={`ai-${use}`} label={USES[use]} value={choice[use]} models={models} disabled={busy} onChange={(m) => choose(use, m)} />
      ))}
      {note && <p role="status" className="mt-2 text-sm text-neutral-600">{note}</p>}
      {(error || ai.error) && <p role="alert" className="mt-2 text-sm text-error">{error || ai.error}</p>}

      <h3 className="mt-5 font-semibold">Подписка ChatGPT: {chatgpt.connected ? 'подключена' : 'не подключена'}</h3>
      {chatgpt.connected ? (
        <>
          {chatgpt.email && <p className="text-sm text-neutral-600 [overflow-wrap:anywhere]">{chatgpt.email}</p>}
          <p className="mt-1 text-sm text-neutral-600">Лимит общий с вашим ChatGPT. Пробный режим всё равно работает на Claude.</p>
          <div className="flex flex-wrap gap-x-5">
            <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer" className={LINK}>Сколько потрачено</a>
            {leaving ? (
              <>
                <button type="button" disabled={busy} onClick={leave} className={LINK}>Да, отключить</button>
                <button type="button" disabled={busy} onClick={() => setLeaving(false)} className={LINK}>Оставить</button>
              </>
            ) : <button type="button" disabled={busy} onClick={() => setLeaving(true)} className={LINK}>Отключить</button>}
          </div>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-neutral-600">После входа ИИ сможет тратить лимиты вашей подписки. Тексты заявок и фото тогда уходят в OpenAI, а телефон и адрес из заявки — нет.</p>
          {/* Plain links: they leave the site, so Next must not prefetch them. */}
          <a href="/api/admin/ai/chatgpt" target="_blank" rel="noreferrer" onClick={() => setStarted(true)} className="btn btn-md btn-outline-dark mt-3 w-full">Войти в ChatGPT</a>
          {chatgpt.known && <a href="/api/admin/ai/chatgpt?new=1" target="_blank" rel="noreferrer" onClick={() => setStarted(true)} className={LINK}>Войти в другой аккаунт</a>}
          {started && (
            <form onSubmit={finish} className="mt-3">
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>В новой вкладке войдите в ChatGPT и разрешите доступ.</li>
                <li>Откроется страница с ошибкой, её адрес начинается с 127.0.0.1. Так и должно быть.</li>
                <li>Скопируйте весь адрес этой страницы и вставьте сюда. Никому его не присылайте.</li>
              </ol>
              <label htmlFor="ai-address" className="mt-3 block text-sm font-semibold">Адрес страницы</label>
              <input
                id="ai-address" value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false}
                className="mt-1 min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-base"
              />
              <button disabled={busy || !address.trim()} className="btn btn-md btn-secondary mt-2 w-full disabled:opacity-50">{busy ? 'Подключаю…' : 'Подключить'}</button>
            </form>
          )}
        </>
      )}
    </section>
  );
}

export const modelName = ({ provider, model }: AiModel, models: ChatgptModel[]) => (
  provider === 'claude' ? CLAUDE_MODELS.find((m) => m.id === model)?.name ?? model : `ChatGPT: ${models.find((m) => m.id === model)?.name ?? model}`
);
