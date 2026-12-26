'use client';

import { useEffect, useRef } from 'react';
import Icon from './Icon';

/**
 * A panel over the page: from the bottom on a phone, in the middle on a computer. Its content stays alive while closed.
 * `onClose` may leave it open, to ask first. A browser can close it anyway, so the effect runs each time.
 */
export default function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open) ref.current?.close();
  });

  return (
    <dialog
      ref={ref} aria-label={title}
      // The event can come late, when the sheet is open again.
      onClose={(e) => { if (!e.currentTarget.open) onClose(); }}
      // A browser lets a page refuse to close only once in a row, so Escape doesn't reach it.
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}
      onCancel={(e) => { if (e.cancelable) { e.preventDefault(); onClose(); } }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="sheet m-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-y-auto rounded-t-3xl bg-white text-text-dark backdrop:bg-primary-900/45 sm:m-auto sm:max-w-md sm:rounded-3xl"
    >
      <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-heading text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Закрыть" className="-mr-2 flex size-11 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100"><Icon name="close" /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
