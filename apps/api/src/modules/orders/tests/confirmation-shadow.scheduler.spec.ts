/**
 * Confirmation shadow scheduler gate and lifecycle coverage: the feature
 * gate is the rollout safety contract, so its behavior is verified directly.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ConfirmationShadowScheduler,
  confirmationPolicyMode,
} from '../confirmation-policy/confirmation-shadow.scheduler';
import type { ConfirmationShadowEvaluatorService } from '../confirmation-policy/confirmation-shadow-evaluator.service';

const ENV_KEYS = [
  'ORDER_CONFIRMATION_POLICY_MODE',
  'ORDER_CONFIRMATION_SHADOW_INTERVAL_MS',
  'ORDER_CONFIRMATION_SHADOW_INITIAL_DELAY_MS',
];

function saveEnv() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(saved: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key] as string;
  }
  // Test-environment invariant: the gate is always off after a spec unless
  // the test itself is actively exercising another mode.
  process.env.ORDER_CONFIRMATION_POLICY_MODE = 'off';
}

function fakeEvaluator() {
  return {
    evaluatePendingOrders: vi.fn(async () => 0),
  } as unknown as ConfirmationShadowEvaluatorService & {
    evaluatePendingOrders: ReturnType<typeof vi.fn>;
  };
}

describe('confirmation shadow scheduler', () => {
  const saved = saveEnv();
  afterEach(() => restoreEnv(saved));

  it('defaults to off and never starts passes', async () => {
    delete process.env.ORDER_CONFIRMATION_POLICY_MODE;
    expect(confirmationPolicyMode()).toBe('off');
    const evaluator = fakeEvaluator();
    const scheduler = new ConfirmationShadowScheduler(evaluator);
    scheduler.onModuleInit();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(evaluator.evaluatePendingOrders).not.toHaveBeenCalled();
    await scheduler.onModuleDestroy();
  });

  it('rejects enforced mode loudly because enforcement does not exist', () => {
    process.env.ORDER_CONFIRMATION_POLICY_MODE = 'enforced';
    expect(() => confirmationPolicyMode()).toThrow(/not implemented/);
  });

  it('shadow mode starts passes on the configured cadence', async () => {
    process.env.ORDER_CONFIRMATION_POLICY_MODE = 'shadow';
    process.env.ORDER_CONFIRMATION_SHADOW_INTERVAL_MS = '25';
    process.env.ORDER_CONFIRMATION_SHADOW_INITIAL_DELAY_MS = '5';
    expect(confirmationPolicyMode()).toBe('shadow');
    const evaluator = fakeEvaluator();
    const scheduler = new ConfirmationShadowScheduler(evaluator);
    scheduler.onModuleInit();
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(evaluator.evaluatePendingOrders).toHaveBeenCalled();
    await scheduler.onModuleDestroy();
  });

  it('does not overlap in-process passes and drains during shutdown', async () => {
    process.env.ORDER_CONFIRMATION_POLICY_MODE = 'shadow';
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const evaluator = {
      evaluatePendingOrders: vi.fn(() => gate.then(() => 1)),
    } as unknown as ConfirmationShadowEvaluatorService & {
      evaluatePendingOrders: ReturnType<typeof vi.fn>;
    };
    const scheduler = new ConfirmationShadowScheduler(evaluator);
    const first = scheduler.runScheduledPass();
    const second = await scheduler.runScheduledPass();
    expect(second).toBeUndefined();
    expect(evaluator.evaluatePendingOrders).toHaveBeenCalledTimes(1);
    const destroy = scheduler.onModuleDestroy();
    release();
    await Promise.all([first, destroy]);
    // After shutdown, new passes are refused.
    expect(await scheduler.runScheduledPass()).toBeUndefined();
  });
});
