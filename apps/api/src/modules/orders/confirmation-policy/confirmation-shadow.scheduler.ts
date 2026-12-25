import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { ConfirmationShadowEvaluatorService } from './confirmation-shadow-evaluator.service';

function positiveIntegerEnv(name: string, fallback: number, maximum: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(maximum, value);
}

/**
 * Feature gate for the confirmation policy. `off` never starts the pass;
 * `shadow` records decisions without touching orders. `enforced` is not
 * implemented in release 1 and must fail loudly rather than half-enforce.
 */
export function confirmationPolicyMode(): 'off' | 'shadow' {
  const configured = (process.env.ORDER_CONFIRMATION_POLICY_MODE ?? 'off').toLowerCase();
  if (configured === 'shadow') return 'shadow';
  if (configured === 'enforced') {
    throw new Error('ORDER_CONFIRMATION_POLICY_MODE=enforced is not implemented in this release');
  }
  return 'off';
}

/**
 * Host adapter for shadow confirmation evaluation. Mirrors the delivery
 * worker posture: bounded cadence, no in-process overlap, graceful shutdown,
 * and no interference with checkout latency because evaluation consumes the
 * durable event stream asynchronously.
 */
@Injectable()
export class ConfirmationShadowScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConfirmationShadowScheduler.name);
  private timer?: NodeJS.Timeout;
  private initialTimer?: NodeJS.Timeout;
  private running = false;
  private inFlight?: Promise<number | undefined>;
  private stopping = false;

  constructor(private readonly evaluator: ConfirmationShadowEvaluatorService) {}

  onModuleInit(): void {
    if (confirmationPolicyMode() !== 'shadow') {
      this.logger.log('Confirmation shadow evaluation disabled by environment');
      return;
    }
    const intervalMs = positiveIntegerEnv('ORDER_CONFIRMATION_SHADOW_INTERVAL_MS', 5_000, 60_000);
    const initialDelayMs = positiveIntegerEnv(
      'ORDER_CONFIRMATION_SHADOW_INITIAL_DELAY_MS',
      2_000,
      60_000,
    );
    this.timer = setInterval(() => {
      void this.runScheduledPass();
    }, intervalMs);
    this.timer.unref();
    this.initialTimer = setTimeout(() => {
      void this.runScheduledPass();
    }, initialDelayMs);
    this.initialTimer.unref();
    this.logger.log('Confirmation shadow evaluation enabled', { intervalMs, initialDelayMs });
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    if (this.initialTimer) clearTimeout(this.initialTimer);
    if (this.inFlight) {
      await Promise.race([this.inFlight, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    }
  }

  /** Exposed for tests; scheduled passes funnel through the same guard. */
  async runScheduledPass(): Promise<number | undefined> {
    if (this.running || this.stopping) return undefined;
    this.running = true;
    const pass = this.evaluator
      .evaluatePendingOrders()
      .catch((error: unknown) => {
        this.logger.error('Confirmation shadow pass failed', {
          errorName: error instanceof Error ? error.name : 'unknown',
        });
        return undefined;
      })
      .finally(() => {
        this.running = false;
      });
    this.inFlight = pass;
    return pass;
  }
}
