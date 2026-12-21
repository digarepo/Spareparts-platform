/**
 * Framework-agnostic multi-file upload queue.
 *
 * @remarks One file moves through the caller-provided pipeline at a time per
 * lane; lanes run concurrently up to `concurrency`. Every item carries its
 * own phase, byte-progress fraction and failure so the UI can render honest
 * per-file state instead of a single aggregate spinner. Failed items keep
 * their file reference so the caller can retry them in place; completed
 * items are immutable evidence of what succeeded.
 *
 * The pipeline itself is owned by the caller because each surface has its
 * own intent/confirm contract. The queue owns ordering, concurrency,
 * cancellation and progress bookkeeping.
 */

export type UploadQueuePhase =
  | 'queued'
  | 'preparing'
  | 'uploading'
  | 'confirming'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface UploadQueueItem<F = File> {
  id: string;
  file: F;
  /** Display name captured at enqueue time so renames cannot confuse the UI. */
  fileName: string;
  byteSize: number;
  phase: UploadQueuePhase;
  /** Byte-transfer fraction 0..1, meaningful while `phase === 'uploading'`. */
  progress: number;
  /** Opaque per-surface metadata attached at enqueue time (e.g. alt text). */
  meta?: unknown;
  error?: string;
  /** Correlation reference returned by the surface pipeline, when available. */
  correlationReference?: string;
}

export interface UploadPipelineCallbacks {
  setPhase: (
    phase: Exclude<UploadQueuePhase, 'queued' | 'completed' | 'failed' | 'cancelled'>,
  ) => void;
  setProgress: (fraction: number) => void;
  setCorrelationReference: (reference: string) => void;
  signal: AbortSignal;
}

export interface UploadQueueOptions<F = File> {
  /** Maximum number of concurrent transfers. Defaults to 2. */
  concurrency?: number;
  /** Surface pipeline: intent, byte transfer, confirm, attach. */
  execute: (item: UploadQueueItem<F>, callbacks: UploadPipelineCallbacks) => Promise<void>;
  /** Called synchronously after every state mutation with the full snapshot. */
  onChange?: (items: readonly UploadQueueItem<F>[]) => void;
  idFactory?: () => string;
}

export interface UploadQueue<F = File> {
  /**
   * Adds files to the queue and immediately starts pumping.
   *
   * @remarks `meta` is either one shared value or a per-file factory
   * evaluated synchronously at enqueue time — before any pipeline starts —
   * so executors can always rely on item metadata being present.
   */
  enqueue: <M = unknown>(
    files: readonly F[],
    meta?: M | ((file: F, index: number) => M),
  ) => UploadQueueItem<F>[];
  retry: (id: string) => void;
  cancel: (id: string) => void;
  remove: (id: string) => void;
  clearFinished: () => void;
  getItems: () => readonly UploadQueueItem<F>[];
  subscribe: (listener: (items: readonly UploadQueueItem<F>[]) => void) => () => void;
  destroy: () => void;
}

const TERMINAL: ReadonlySet<UploadQueuePhase> = new Set(['completed', 'failed', 'cancelled']);

export function createUploadQueue<F = File>(options: UploadQueueOptions<F>): UploadQueue<F> {
  const concurrency = Math.max(1, options.concurrency ?? 2);
  const idFactory =
    options.idFactory ??
    (() =>
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `upload-${Math.random().toString(36).slice(2)}`);

  const items: UploadQueueItem<F>[] = [];
  const controllers = new Map<string, AbortController>();
  const listeners = new Set<(items: readonly UploadQueueItem<F>[]) => void>();
  let running = 0;
  let destroyed = false;

  const snapshot = () => items.slice();

  const notify = () => {
    const state = snapshot();
    options.onChange?.(state);
    for (const listener of listeners) listener(state);
  };

  const mutate = (id: string, patch: Partial<UploadQueueItem<F>>) => {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    Object.assign(item, patch);
    notify();
  };

  const pump = () => {
    if (destroyed) return;
    while (running < concurrency) {
      const next = items.find((entry) => entry.phase === 'queued');
      if (!next) return;
      void run(next);
    }
  };

  const run = async (item: UploadQueueItem<F>) => {
    running += 1;
    const controller = new AbortController();
    controllers.set(item.id, controller);
    const callbacks: UploadPipelineCallbacks = {
      setPhase: (phase) => mutate(item.id, { phase }),
      setProgress: (fraction) => mutate(item.id, { progress: Math.min(1, Math.max(0, fraction)) }),
      setCorrelationReference: (reference) => mutate(item.id, { correlationReference: reference }),
      signal: controller.signal,
    };
    try {
      mutate(item.id, { phase: 'preparing', error: undefined });
      await options.execute(item, callbacks);
      mutate(item.id, { phase: 'completed', progress: 1 });
    } catch (error) {
      if (controller.signal.aborted) {
        mutate(item.id, { phase: 'cancelled', error: undefined });
      } else {
        mutate(item.id, {
          phase: 'failed',
          error: error instanceof Error ? error.message : 'upload-failed',
        });
      }
    } finally {
      controllers.delete(item.id);
      running -= 1;
      pump();
    }
  };

  return {
    enqueue(files, meta) {
      const added: UploadQueueItem<F>[] = [];
      files.forEach((file, index) => {
        const item: UploadQueueItem<F> = {
          id: idFactory(),
          file,
          fileName: (file as { name?: string }).name ?? 'file',
          byteSize: (file as { size?: number }).size ?? 0,
          phase: 'queued',
          progress: 0,
          meta:
            typeof meta === 'function'
              ? (meta as (file: F, index: number) => unknown)(file, index)
              : meta,
        };
        items.push(item);
        added.push(item);
      });
      notify();
      pump();
      return added;
    },
    retry(id) {
      const item = items.find((entry) => entry.id === id);
      if (!item || item.phase !== 'failed') return;
      mutate(id, { phase: 'queued', progress: 0, error: undefined });
      pump();
    },
    cancel(id) {
      const item = items.find((entry) => entry.id === id);
      if (!item || TERMINAL.has(item.phase)) return;
      const controller = controllers.get(id);
      if (controller) {
        controller.abort();
      } else {
        mutate(id, { phase: 'cancelled' });
      }
    },
    remove(id) {
      const item = items.find((entry) => entry.id === id);
      if (!item) return;
      if (!TERMINAL.has(item.phase)) return;
      const index = items.indexOf(item);
      items.splice(index, 1);
      notify();
    },
    clearFinished() {
      for (let index = items.length - 1; index >= 0; index -= 1) {
        const entry = items[index];
        if (entry && (entry.phase === 'completed' || entry.phase === 'cancelled')) {
          items.splice(index, 1);
        }
      }
      notify();
    },
    getItems: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    destroy() {
      destroyed = true;
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      listeners.clear();
    },
  };
}
