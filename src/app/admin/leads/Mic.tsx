'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Icon from '../Icon';

// Speech recognition isn't in TypeScript's DOM types. Only what is used here.
interface Recognition {
  lang: string;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type Speech = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const engine = () => (window as Speech).SpeechRecognition ?? (window as Speech).webkitSpeechRecognition;
const never = () => () => {};

/** Dictation in Russian, where the browser has it. */
export default function Mic({ onText, onError, disabled }: { onText: (text: string) => void; onError: (message: string) => void; disabled: boolean }) {
  const supported = useSyncExternalStore(never, () => Boolean(engine()), () => false);
  const [listening, setListening] = useState(false);
  const active = useRef<Recognition | null>(null);

  useEffect(() => () => active.current?.abort(), []);

  function toggle() {
    if (listening) return active.current?.stop();
    const Engine = engine();
    if (!Engine) return;
    const rec = new Engine();
    rec.lang = 'ru-RU';
    rec.onresult = (e) => onText(Array.from(e.results, (r) => r[0].transcript).join(' ').trim());
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') onError('Браузер не дал доступ к микрофону');
      else if (e.error !== 'aborted' && e.error !== 'no-speech') onError('Диктовка не сработала. Попробуйте микрофон на клавиатуре');
    };
    rec.onend = () => setListening(false);
    active.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      onError('Диктовка не сработала. Попробуйте микрофон на клавиатуре');
    }
  }

  if (!supported) return null;
  return (
    <button
      type="button" onClick={toggle} disabled={disabled} aria-pressed={listening} aria-label={listening ? 'Остановить диктовку' : 'Надиктовать по-русски'}
      className={`flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50 ${listening ? 'animate-pulse bg-error text-white' : 'bg-primary-100 text-primary-700'}`}
    >
      <Icon name="mic" />
    </button>
  );
}
