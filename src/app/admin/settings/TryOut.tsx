'use client';

import { useState } from 'react';
import type { AiModel } from '@/lib/admin/aiModels';
import type { ChatgptModel } from '@/lib/admin/chatgpt';
import { TRY_MAX_MESSAGES, TRY_MAX_TEXT, type Rules } from '@/lib/admin/rules';
import { call } from '../api';
import { modelName } from './AiSettings';
import ModelSelect from './ModelSelect';

interface Line { from: 'customer' | 'business'; text: string; russian?: string; by?: string }

/** A chat with an invented customer, to see how the AI follows the rules. */
export default function TryOut({ rules, chosen, models }: { rules: Rules; chosen: AiModel; models: ChatgptModel[] }) {
  // Null means the model chosen for replies.
  const [other, setOther] = useState<AiModel | null>(null);
  const model = other ?? chosen;
  const [service, setService] = useState('');
  const [text, setText] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /** The list ends with the customer's message. */
  async function ask(asked: Line[]) {
    setBusy(true);
    setError('');
    setLines(asked);
    try {
      const { reply, russian } = await call<{ reply: string; russian: string }>('/api/admin/settings/try', 'POST', {
        rules, model, service, messages: asked.map((l) => ({ from: l.from, text: l.text })),
      });
      setLines([...asked, { from: 'business', text: reply, russian, by: modelName(model, models) }]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function send(e: React.FormEvent) {
    e.preventDefault();
    const said = text.trim();
    if (!said || busy) return;
    setText('');
    ask([...lines, { from: 'customer', text: said }]);
  }

  const lastAsked = lines.findLastIndex((l) => l.from === 'customer');
  const full = lines.length >= TRY_MAX_MESSAGES - 1;

  return (
    <section aria-labelledby="try-title" className="card mt-8 p-4">
      <h2 id="try-title" className="font-heading text-lg font-bold">Проверить ответы ИИ</h2>
      <p className="mt-1 text-sm text-neutral-600">Напишите как клиент, по-английски или по-русски. ИИ ответит по правилам из полей выше, даже если вы их ещё не сохранили. Никому ничего не отправляется.</p>
      <form onSubmit={send} className="mt-3">
        <label htmlFor="try-service" className="text-sm font-semibold">Услуга, если нужна</label>
        <input
          id="try-service" value={service} onChange={(e) => setService(e.target.value)} maxLength={100} placeholder="Например: TV Mounting"
          className="mt-1 min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-base"
        />
        <ModelSelect id="try-model" label="Модель для этой проверки" value={model} models={models} disabled={busy} onChange={setOther} />
        {lines.length > 0 && (
          <ol aria-label="Пробная переписка" className="mt-3 flex flex-col gap-2 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
            {lines.map((l, i) => (
              <li key={i} className={`max-w-[88%] rounded-xl px-3 py-2 ${l.from === 'business' ? 'self-end bg-primary-100' : 'self-start bg-neutral-100'}`}>
                <p className="whitespace-pre-line">{l.text}</p>
                {l.russian && <p className="mt-1.5 whitespace-pre-line border-t border-neutral-300 pt-1.5 text-neutral-600">{l.russian}</p>}
                <p className="mt-1 text-xs text-neutral-600">{l.from === 'business' ? l.by : 'Клиент'}</p>
              </li>
            ))}
          </ol>
        )}
        {busy && <p role="status" className="mt-2 text-sm text-neutral-600">ИИ пишет…</p>}
        {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}
        {full ? <p className="mt-3 text-sm text-neutral-600">Переписка стала длинной. Начните заново.</p> : (
          <>
            <label htmlFor="try-text" className="mt-3 block text-sm font-semibold">Сообщение клиента</label>
            <textarea
              id="try-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={TRY_MAX_TEXT} rows={2}
              className="field-sizing-content mt-1 min-h-20 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base"
            />
            <button disabled={busy || !text.trim()} className="btn btn-md btn-secondary mt-2 w-full disabled:opacity-50">Показать ответ ИИ</button>
          </>
        )}
        {lastAsked >= 0 && (
          <div className="-mx-3 mt-1 flex flex-wrap gap-1">
            <button type="button" disabled={busy} onClick={() => ask(lines.slice(0, lastAsked + 1))} className="min-h-11 px-3 text-sm font-medium text-primary-700 disabled:opacity-50">Ответить ещё раз</button>
            <button type="button" disabled={busy} onClick={() => { setLines([]); setError(''); }} className="min-h-11 px-3 text-sm font-medium text-primary-700 disabled:opacity-50">Начать заново</button>
          </div>
        )}
      </form>
    </section>
  );
}
