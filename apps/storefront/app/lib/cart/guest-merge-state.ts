import { peekCartSessionToken } from './server-cart';

/**
 * Reactive guest cart-merge state (leaf module).
 *
 * @remarks
 * This store coordinates two otherwise independent consumers without
 * creating an import cycle:
 * - the conversion effect, which performs exactly one merge attempt per
 *   auth/browser transition, and
 * - the server-cart sync hook, which must pause while a merge is pending
 *   or in flight. `PUT /carts/lines` is a full-replacement sync, so letting
 *   it run before the merge settles would overwrite the merged server cart
 *   with pre-merge local intent and silently destroy merged content.
 *
 * State is memory-only on purpose: the same guest token can accumulate new
 * cart content after a sign-out, so a persisted completion marker could
 * wrongly suppress a later legitimate merge. Every sign-in transition in a
 * fresh page load pays at most one idempotent round trip. Records are
 * cleared when the session drops to unauthenticated, which re-arms exactly
 * one attempt for the next transition.
 */

export type GuestCartMergePhase = 'required' | 'in-flight' | 'succeeded' | 'failed';

export interface GuestCartMergeRecord {
  phase: GuestCartMergePhase;
  /** True when the merge combined lines whose price snapshots differed. */
  requiresValidation?: boolean;
  /** True when merged content was absorbed into local cart intent. */
  absorbed?: boolean;
}

const mergeRecords = new Map<string, GuestCartMergeRecord>();
let mergeStateVersion = 0;
const mergeListeners = new Set<() => void>();

function mergeKey(accountId: string, token: string): string {
  return `${accountId}:${token}`;
}

function notifyMergeListeners(): void {
  mergeStateVersion += 1;
  for (const listener of mergeListeners) listener();
}

/** Subscribes to merge state changes (useSyncExternalStore). */
export function subscribeGuestMergeState(listener: () => void): () => void {
  mergeListeners.add(listener);
  return () => mergeListeners.delete(listener);
}

/** Monotonic version for useSyncExternalStore snapshot invalidation. */
export function guestMergeStateVersion(): number {
  return mergeStateVersion;
}

/** Resolves the merge phase for one account+token pair. */
export function guestCartMergePhase(accountId: string, token: string): GuestCartMergePhase {
  return mergeRecords.get(mergeKey(accountId, token))?.phase ?? 'required';
}

/** Reads the full merge record for surfaces that render outcomes. */
export function guestCartMergeRecord(
  accountId: string,
  token: string,
): GuestCartMergeRecord | null {
  return mergeRecords.get(mergeKey(accountId, token)) ?? null;
}

/**
 * True when a merge for this account is owed or underway and the
 * full-replacement cart sync must wait. Computed synchronously from current
 * storage so the gate is already closed on the first render of a sign-in
 * transition, before any effect has run.
 */
export function isGuestCartMergeBlocking(accountId: string): boolean {
  const token = peekCartSessionToken();
  if (!token) return false;
  const phase = guestCartMergePhase(accountId, token);
  return phase === 'required' || phase === 'in-flight';
}

/** Marks a merge attempt started. Returns false when one is already in flight. */
export function beginGuestCartMerge(accountId: string, token: string): boolean {
  const key = mergeKey(accountId, token);
  if (mergeRecords.get(key)?.phase === 'in-flight') return false;
  mergeRecords.set(key, { phase: 'in-flight' });
  notifyMergeListeners();
  return true;
}

/** Settles a successful merge attempt. */
export function settleGuestCartMergeSucceeded(
  accountId: string,
  token: string,
  result: { requiresValidation: boolean; absorbed: boolean },
): void {
  mergeRecords.set(mergeKey(accountId, token), {
    phase: 'succeeded',
    requiresValidation: result.requiresValidation,
    absorbed: result.absorbed,
  });
  notifyMergeListeners();
}

/**
 * Settles a failed merge attempt for this browser session. Failure never
 * retries automatically within the session; guest cart behavior simply
 * resumes (the local intent cart keeps syncing exactly as it does for any
 * signed-in customer without conversion).
 */
export function settleGuestCartMergeFailed(accountId: string, token: string): void {
  mergeRecords.set(mergeKey(accountId, token), { phase: 'failed' });
  notifyMergeListeners();
}

/**
 * Clears every merge record. Called by the conversion effect when the
 * session drops to unauthenticated so the next sign-in transition re-arms
 * exactly one attempt (the guest token may have accumulated new carts).
 */
export function resetGuestCartMergeState(): void {
  if (mergeRecords.size === 0) return;
  mergeRecords.clear();
  notifyMergeListeners();
}
