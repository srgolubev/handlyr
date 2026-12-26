'use client';

import { useSyncExternalStore } from 'react';

/** A switch remembered on this device. On until it's switched off. */
export function remembered(key: string) {
  const listeners = new Set<() => void>();
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  };
  const read = () => {
    try {
      return localStorage.getItem(key) !== 'off';
    } catch {
      return true; // Storage can be blocked in private mode.
    }
  };
  return {
    useValue: () => useSyncExternalStore(subscribe, read, () => true),
    set(on: boolean) {
      try {
        localStorage.setItem(key, on ? 'on' : 'off');
      } catch { /* The choice just won't be remembered. */ }
      listeners.forEach((fn) => fn());
    },
  };
}
