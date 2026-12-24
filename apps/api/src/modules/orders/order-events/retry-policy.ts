import { createHash } from 'node:crypto';

const BASE_DELAY_MS = 1_000;
const MAX_BASE_DELAY_MS = 60_000;
const MIN_DELAY_MS = 250;
const JITTER_RATIO = 0.25;

/**
 * Computes deterministic bounded exponential backoff with ±25% jitter.
 *
 * The jitter seed is the delivery and attempt identity, so retry timing is
 * stable across worker restarts while independent deliveries spread load.
 */
export function computeOrderEventRetryDelayMs(attempt: number, seed: string): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const exponential = Math.min(MAX_BASE_DELAY_MS, BASE_DELAY_MS * 2 ** (safeAttempt - 1));
  const digest = createHash('sha256').update(`order-event-retry:${seed}`).digest();
  const jitterUnit = digest.readUInt32BE(0) / 0xffffffff;
  const jitter = 1 - JITTER_RATIO + jitterUnit * JITTER_RATIO * 2;
  return Math.max(MIN_DELAY_MS, Math.round(exponential * jitter));
}
