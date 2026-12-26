'use client';

import { useEffect } from 'react';
import { renew } from './push';

/** On every page: keeps notifications alive and follows a tapped one. The chats page opens the chat itself. */
export default function PushSync({ onLeads }: { onLeads: boolean }) {
  useEffect(() => { renew().catch(() => {}); }, []);
  useEffect(() => {
    if (onLeads) return;
    const open = (e: MessageEvent) => { if (typeof e.data?.open === 'string') location.assign(e.data.open); };
    const worker = navigator.serviceWorker;
    worker?.addEventListener('message', open);
    return () => worker?.removeEventListener('message', open);
  }, [onLeads]);
  return null;
}
