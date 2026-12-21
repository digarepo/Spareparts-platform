'use client';

import * as React from 'react';
import {
  createUploadQueue,
  type UploadQueue,
  type UploadQueueItem,
  type UploadQueueOptions,
} from '../lib/upload-queue';

/**
 * React binding for the framework-agnostic upload queue.
 *
 * @remarks The `execute` pipeline must be referentially stable for the
 * lifetime of the queue; wrap it in `useCallback` or `useRef` at the call
 * site. The queue is scoped to the component's effect lifetime: unmounting
 * aborts every in-flight transfer. StrictMode's double-mount in development
 * is handled by recreating the queue on the remount effect — safe because
 * nothing can have been enqueued before the first effect pair completes.
 */
export function useUploadQueue<F = File>(
  execute: UploadQueueOptions<F>['execute'],
  options?: { concurrency?: number },
): {
  items: readonly UploadQueueItem<F>[];
  enqueue: <M = unknown>(
    files: readonly F[],
    meta?: M | ((file: F, index: number) => M),
  ) => UploadQueueItem<F>[];
  retry: (id: string) => void;
  cancel: (id: string) => void;
  remove: (id: string) => void;
  clearFinished: () => void;
} {
  const executeRef = React.useRef(execute);
  executeRef.current = execute;
  const concurrencyRef = React.useRef(options?.concurrency);
  const [items, setItems] = React.useState<readonly UploadQueueItem<F>[]>([]);
  const queueRef = React.useRef<UploadQueue<F> | null>(null);

  const build = React.useCallback(() => {
    const queue = createUploadQueue<F>({
      concurrency: concurrencyRef.current,
      execute: (item, callbacks) => executeRef.current(item, callbacks),
      onChange: setItems,
    });
    return queue;
  }, []);

  if (queueRef.current === null) {
    queueRef.current = build();
  }

  React.useEffect(() => {
    if (queueRef.current === null) {
      // StrictMode remount: the first effect cleanup destroyed the initial
      // queue, so the remounted component builds a fresh one. Nothing can
      // have been enqueued before this point, so no work is lost.
      queueRef.current = build();
    }
    return () => {
      queueRef.current?.destroy();
      queueRef.current = null;
    };
  }, [build]);

  return {
    items,
    enqueue: React.useCallback((files, meta) => queueRef.current?.enqueue(files, meta) ?? [], []),
    retry: React.useCallback((id) => queueRef.current?.retry(id), []),
    cancel: React.useCallback((id) => queueRef.current?.cancel(id), []),
    remove: React.useCallback((id) => queueRef.current?.remove(id), []),
    clearFinished: React.useCallback(() => queueRef.current?.clearFinished(), []),
  };
}
