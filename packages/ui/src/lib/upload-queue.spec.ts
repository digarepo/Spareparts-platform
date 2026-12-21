import { describe, it, expect, vi } from 'vitest';
import { createUploadQueue, type UploadQueueItem } from './upload-queue';

function fakeFile(name: string, size = 100): File {
  return { name, size } as File;
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeQueue(
  execute: (item: UploadQueueItem, callbacks: never) => Promise<void>,
  options: { concurrency?: number } = {},
) {
  return createUploadQueue<File>({
    execute: execute as never,
    concurrency: options.concurrency,
    idFactory: (() => {
      let counter = 0;
      return () => `id-${(counter += 1)}`;
    })(),
  });
}

describe('createUploadQueue', () => {
  it('enqueues files and completes them in order with phase transitions', async () => {
    const phases: string[] = [];
    const queue = makeQueue(async (item, callbacks) => {
      const cb = callbacks as {
        setPhase: (p: string) => void;
        setProgress: (f: number) => void;
      };
      cb.setPhase('uploading');
      cb.setProgress(0.5);
      phases.push(`${item.fileName}:uploading`);
    });
    queue.enqueue([fakeFile('a.jpg')]);
    await vi.waitFor(() => {
      expect(queue.getItems()[0].phase).toBe('completed');
    });
    expect(phases).toEqual(['a.jpg:uploading']);
    const item = queue.getItems()[0];
    expect(item.progress).toBe(1);
    expect(item.error).toBeUndefined();
  });

  it('limits concurrency and starts queued items as lanes free up', async () => {
    const gates = [deferred(), deferred(), deferred()];
    let started = 0;
    const queue = makeQueue(
      async (item) => {
        const index = started;
        started += 1;
        await gates[index].promise;
        void item;
      },
      { concurrency: 2 },
    );
    queue.enqueue([fakeFile('1'), fakeFile('2'), fakeFile('3')]);
    await vi.waitFor(() => expect(started).toBe(2));
    expect(queue.getItems()[2].phase).toBe('queued');
    gates[0].resolve();
    await vi.waitFor(() => expect(started).toBe(3));
    gates[1].resolve();
    gates[2].resolve();
    await vi.waitFor(() =>
      expect(queue.getItems().every((item) => item.phase === 'completed')).toBe(true),
    );
  });

  it('never exceeds three simultaneous transfers under the default configuration', async () => {
    // Acceptance bound: the default configuration must stay within three
    // concurrent byte transfers even with many queued files. Both merchant
    // surfaces further pin concurrency at 2.
    let active = 0;
    let peak = 0;
    const gates: Array<() => void> = [];
    const queue = makeQueue(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => gates.push(() => resolve()));
      active -= 1;
    });
    queue.enqueue(Array.from({ length: 8 }, (_, index) => fakeFile(`batch-${index}.bin`)));
    await vi.waitFor(() => expect(active).toBeGreaterThan(0));
    while (gates.length > 0) {
      const release = gates.shift();
      release?.();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await vi.waitFor(() =>
      expect(queue.getItems().every((item) => item.phase === 'completed')).toBe(true),
    );
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(3);
  });

  it('marks failures with the error and retries them in place', async () => {
    let attempts = 0;
    const queue = makeQueue(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('transfer-failed:network');
    });
    queue.enqueue([fakeFile('b.jpg')]);
    await vi.waitFor(() => expect(queue.getItems()[0].phase).toBe('failed'));
    expect(queue.getItems()[0].error).toBe('transfer-failed:network');
    queue.retry('id-1');
    await vi.waitFor(() => expect(queue.getItems()[0].phase).toBe('completed'));
    expect(attempts).toBe(2);
    expect(queue.getItems()[0].error).toBeUndefined();
  });

  it('does not retry items that are not failed', async () => {
    let runs = 0;
    const queue = makeQueue(async () => {
      runs += 1;
    });
    queue.enqueue([fakeFile('c.jpg')]);
    await vi.waitFor(() => expect(queue.getItems()[0].phase).toBe('completed'));
    queue.retry('id-1');
    expect(runs).toBe(1);
  });

  it('cancels a queued item without running it', async () => {
    const gate = deferred();
    const queue = makeQueue(async () => gate.promise, { concurrency: 1 });
    queue.enqueue([fakeFile('first'), fakeFile('second')]);
    await vi.waitFor(() => expect(queue.getItems()[0].phase).not.toBe('queued'));
    queue.cancel('id-2');
    expect(queue.getItems()[1].phase).toBe('cancelled');
    gate.resolve();
  });

  it('aborts in-flight transfers through the pipeline signal', async () => {
    let observedAbort = false;
    const queue = makeQueue(async (_item, callbacks) => {
      const cb = callbacks as { signal: AbortSignal };
      await new Promise((resolve, reject) => {
        cb.signal.addEventListener('abort', () => {
          observedAbort = true;
          reject(new Error('transfer-failed:aborted'));
        });
      });
    });
    queue.enqueue([fakeFile('d.jpg')]);
    await vi.waitFor(() => expect(queue.getItems()[0].phase).toBe('preparing'));
    queue.cancel('id-1');
    await vi.waitFor(() => expect(queue.getItems()[0].phase).toBe('cancelled'));
    expect(observedAbort).toBe(true);
  });

  it('removes only terminal items and clears finished entries', async () => {
    const gate = deferred();
    const queue = makeQueue(async () => gate.promise, { concurrency: 1 });
    queue.enqueue([fakeFile('x'), fakeFile('y')]);
    await vi.waitFor(() => expect(queue.getItems()[0].phase).not.toBe('queued'));
    queue.remove('id-1');
    expect(queue.getItems()).toHaveLength(2);
    queue.cancel('id-1');
    gate.resolve();
    await vi.waitFor(() => {
      const phases = queue.getItems().map((item) => item.phase);
      expect(phases.every((phase) => phase === 'cancelled' || phase === 'completed')).toBe(true);
    });
    queue.clearFinished();
    expect(queue.getItems()).toHaveLength(0);
  });

  it('clamps progress fractions into the 0..1 range', async () => {
    const queue = makeQueue(async (_item, callbacks) => {
      const cb = callbacks as { setProgress: (f: number) => void; setPhase: (p: never) => void };
      cb.setPhase('uploading');
      cb.setProgress(1.4);
    });
    queue.enqueue([fakeFile('z.jpg')]);
    await vi.waitFor(() => expect(queue.getItems()[0].progress).toBe(1));
  });

  it('notifies subscribers on every mutation and unsubscribes cleanly', async () => {
    const seen: number[] = [];
    const queue = makeQueue(async () => undefined);
    const unsubscribe = queue.subscribe((items) => seen.push(items.length));
    queue.enqueue([fakeFile('n.jpg')]);
    await vi.waitFor(() => expect(queue.getItems()[0].phase).toBe('completed'));
    unsubscribe();
    queue.enqueue([fakeFile('m.jpg')]);
    const beforeFinal = seen.length;
    await vi.waitFor(() => expect(queue.getItems()[1].phase).toBe('completed'));
    expect(seen.length).toBe(beforeFinal);
    expect(seen.length).toBeGreaterThan(2);
  });

  it('destroy aborts in-flight work and stops pumping', async () => {
    const gate = deferred();
    const queue = makeQueue(async () => gate.promise, { concurrency: 1 });
    queue.enqueue([fakeFile('q'), fakeFile('r')]);
    await vi.waitFor(() => expect(queue.getItems()[0].phase).not.toBe('queued'));
    queue.destroy();
    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(queue.getItems()[1].phase).toBe('queued');
  });

  it('attaches per-file metadata synchronously through the factory', async () => {
    const seenMeta: unknown[] = [];
    const queue = makeQueue(async (item) => {
      seenMeta.push(item.meta);
    });
    const files = [fakeFile('one'), fakeFile('two')];
    queue.enqueue(files, (file) => ({ label: `meta-${file.name}` }));
    await vi.waitFor(() =>
      expect(queue.getItems().every((item) => item.phase === 'completed')).toBe(true),
    );
    expect(seenMeta).toEqual([{ label: 'meta-one' }, { label: 'meta-two' }]);
    expect(queue.getItems()[0].meta).toEqual({ label: 'meta-one' });
  });

  it('shares one metadata object when no factory is given', async () => {
    const shared = { batch: 'abc' };
    const queue = makeQueue(async () => undefined);
    queue.enqueue([fakeFile('s1'), fakeFile('s2')], shared);
    expect(queue.getItems()[0].meta).toBe(shared);
    expect(queue.getItems()[1].meta).toBe(shared);
  });
});
