/**
 * Browser connectivity state hook.
 *
 * @remarks
 * - **Scope:** shared presentational primitive for all three applications.
 * - **Authority:** the browser online and offline events plus `navigator.onLine`.
 * - **Invariants:** renders truthfully on first paint (no false offline flash)
 *   and reacts to connectivity changes without polling.
 */

import { useSyncExternalStore } from 'react';

function subscribe(callback: () => void): () => void {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function getSnapshot(): boolean {
  return navigator.onLine;
}

function getServerSnapshot(): boolean {
  return true;
}

/**
 * Reports whether the browser currently believes it is online.
 *
 * @returns True while the browser reports connectivity, false once offline.
 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
