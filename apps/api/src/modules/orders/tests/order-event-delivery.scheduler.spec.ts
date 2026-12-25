import { afterEach, describe, expect, it, vi } from 'vitest';

import { OrderEventDeliveryScheduler } from '../order-events/order-event-delivery.scheduler';
import type { OrderEventWorkerPassResult } from '../order-events/order-event-delivery.service';

describe('OrderEventDeliveryScheduler', () => {
  const result: OrderEventWorkerPassResult = {
    fanout: 0,
    claimed: 0,
    delivered: 0,
    suppressed: 0,
    retried: 0,
    dead: 0,
    fenced: 0,
  };

  it('does not overlap local worker passes', async () => {
    let finishFirst: ((value: OrderEventWorkerPassResult) => void) | undefined;
    const runWorkerPass = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<OrderEventWorkerPassResult>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValue(result);
    const scheduler = new OrderEventDeliveryScheduler({ runWorkerPass } as never);

    const first = scheduler.runScheduledPass();
    expect(runWorkerPass).toHaveBeenCalledTimes(1);
    await expect(scheduler.runScheduledPass()).resolves.toBeUndefined();
    expect(runWorkerPass).toHaveBeenCalledTimes(1);

    finishFirst?.(result);
    await expect(first).resolves.toEqual(result);
    await expect(scheduler.runScheduledPass()).resolves.toEqual(result);
    expect(runWorkerPass).toHaveBeenCalledTimes(2);
  });

  it('contains pass failures and releases the local overlap guard', async () => {
    const runWorkerPass = vi
      .fn()
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValue(result);
    const scheduler = new OrderEventDeliveryScheduler({ runWorkerPass } as never);

    await expect(scheduler.runScheduledPass()).resolves.toBeUndefined();
    await expect(scheduler.runScheduledPass()).resolves.toEqual(result);
    expect(runWorkerPass).toHaveBeenCalledTimes(2);
  });

  it('stops accepting new passes during shutdown and awaits the in-flight pass', async () => {
    let finishInFlight: ((value: OrderEventWorkerPassResult) => void) | undefined;
    const runWorkerPass = vi.fn().mockImplementation(
      () =>
        new Promise<OrderEventWorkerPassResult>((resolve) => {
          finishInFlight = resolve;
        }),
    );
    const markWorkerStopped = vi.fn().mockResolvedValue(undefined);
    const scheduler = new OrderEventDeliveryScheduler({
      runWorkerPass,
      markWorkerStopped,
    } as never);

    const pass = scheduler.runScheduledPass();
    expect(runWorkerPass).toHaveBeenCalledTimes(1);

    let destroyed = false;
    const destruction = scheduler.onModuleDestroy().then(() => {
      destroyed = true;
    });
    // Destruction waits for the in-flight pass rather than abandoning it.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(destroyed).toBe(false);

    finishInFlight?.(result);
    await pass;
    await destruction;
    expect(destroyed).toBe(true);
    expect(markWorkerStopped).toHaveBeenCalledTimes(1);

    // No new passes start after shutdown begins.
    await expect(scheduler.runScheduledPass()).resolves.toBeUndefined();
    expect(runWorkerPass).toHaveBeenCalledTimes(1);
  });

  it('shutdown without an in-flight pass completes immediately', async () => {
    const markWorkerStopped = vi.fn().mockResolvedValue(undefined);
    const scheduler = new OrderEventDeliveryScheduler({
      runWorkerPass: vi.fn().mockResolvedValue(result),
      markWorkerStopped,
    } as never);
    await expect(scheduler.onModuleDestroy()).resolves.toBeUndefined();
    expect(markWorkerStopped).toHaveBeenCalledTimes(1);
  });

  describe('environment enablement', () => {
    const originalEnabled = process.env.ORDER_EVENT_DELIVERY_WORKER_ENABLED;
    const originalNodeEnv = process.env.NODE_ENV;

    afterEach(() => {
      if (originalEnabled === undefined) delete process.env.ORDER_EVENT_DELIVERY_WORKER_ENABLED;
      else process.env.ORDER_EVENT_DELIVERY_WORKER_ENABLED = originalEnabled;
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      vi.restoreAllMocks();
    });

    it('defaults to disabled outside production and starts only when explicitly enabled', async () => {
      const worker = {
        runWorkerPass: vi.fn().mockResolvedValue(result),
        markWorkerStopped: vi.fn().mockResolvedValue(undefined),
      };
      process.env.NODE_ENV = 'development';
      delete process.env.ORDER_EVENT_DELIVERY_WORKER_ENABLED;
      const disabled = new OrderEventDeliveryScheduler(worker as never);
      const intervalSpy = vi.spyOn(global, 'setInterval');
      const timeoutSpy = vi.spyOn(global, 'setTimeout');
      disabled.onModuleInit();
      expect(intervalSpy).not.toHaveBeenCalled();
      expect(timeoutSpy).not.toHaveBeenCalled();

      process.env.ORDER_EVENT_DELIVERY_WORKER_ENABLED = 'true';
      const enabled = new OrderEventDeliveryScheduler(worker as never);
      enabled.onModuleInit();
      expect(intervalSpy).toHaveBeenCalledTimes(1);
      expect(timeoutSpy).toHaveBeenCalledTimes(1);
      await enabled.onModuleDestroy();
    });
  });
});
