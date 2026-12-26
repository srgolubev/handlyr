'use client';

import { useSyncExternalStore } from 'react';

// Whether Russian translations are shown. Remembered on this device.
const KEY = 'handlyr-translate';
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const read = () => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true; // Storage can be blocked in private mode.
  }
};

export const useTranslation = () => useSyncExternalStore(subscribe, read, () => true);

export function setTranslation(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch { /* The choice just won't be remembered. */ }
  listeners.forEach((fn) => fn());
}
