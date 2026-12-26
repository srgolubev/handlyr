'use client';

import { useEffect, useState } from 'react';
import { UNREAD_EVENT } from './push';

/** Unread chats, on the menu icon. */
export default function UnreadBadge({ initial }: { initial: number }) {
  const [count, setCount] = useState(initial);
  useEffect(() => {
    const change = (e: Event) => setCount((e as CustomEvent<number>).detail);
    window.addEventListener(UNREAD_EVENT, change);
    return () => window.removeEventListener(UNREAD_EVENT, change);
  }, []);
  if (!count) return null;
  return (
    <span className="unread absolute -right-2.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none">
      {count > 99 ? '99+' : count}<span className="sr-only"> непрочитанных</span>
    </span>
  );
}
