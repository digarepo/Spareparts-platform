import {
  GuestConversionFailureReasonSchema,
  GuestCartMergeResponseSchema,
  GuestOrderClaimResponseSchema,
  type GuestCartMergeResponse,
  type GuestOrderClaimResponse,
} from '@spareparts/contracts/customer';

import { api, ApiError } from '../api';

/**
 * Guest-to-account conversion client (Phase D storefront UX).
 *
 * @remarks
 * - Both endpoints are credential-derived: the customer cookie proves the
 *   account and the guest possession token (`x-cart-session`) proves guest
 *   ownership. The request body is intentionally empty; no account, order,
 *   cart, or guest identifier is ever client-selected.
 * - Unlike routine cart traffic, the guest token is attached explicitly
 *   here because signed-in customers stop sending it on cart endpoints
 *   (cookie auth is the stronger identity there). The conversion authority
 *   requires both credentials at once.
 * - Responses are contract-validated at the boundary. Failures surface as
 *   typed outcomes; the caller decides how to degrade and must never
 *   destroy local guest intent on a failure.
 */

const conversionRequestOptions = { actorKind: 'customer' as const };

function possessionHeaders(guestToken: string): Record<string, string> {
  return { 'x-cart-session': guestToken };
}

/**
 * Merges every active cart owned by the token-resolved guest into the
 * authenticated customer's carts. Idempotent: a replay finds no remaining
 * guest carts and returns `noop`.
 */
export function mergeGuestCart(
  guestToken: string,
  signal?: AbortSignal,
): Promise<GuestCartMergeResponse> {
  return api.post(
    '/customer/guest-conversion/cart-merge',
    {},
    { ...conversionRequestOptions, headers: possessionHeaders(guestToken), signal },
    GuestCartMergeResponseSchema,
  );
}

/**
 * Claims one bounded server-selected batch of eligible guest orders for the
 * authenticated customer. Eligibility is enforced server-side: the account
 * identity email must be verified and must match checkout
 * `metadata.contactEmail`, and the orders must still belong to the
 * token-resolved guest.
 */
export function claimGuestOrders(
  guestToken: string,
  signal?: AbortSignal,
): Promise<GuestOrderClaimResponse> {
  return api.post(
    '/customer/guest-conversion/order-claim',
    {},
    { ...conversionRequestOptions, headers: possessionHeaders(guestToken), signal },
    GuestOrderClaimResponseSchema,
  );
}

/**
 * Machine-actionable classification of order-claim denials.
 *
 * @remarks
 * The API envelope carries the canonical status codes but no per-reason
 * error code for conversion denials, so the verified-email and
 * contact-mismatch branches key on the stable server message text. Unknown
 * shapes degrade to `unavailable` rather than guessing.
 */
export type GuestOrderClaimFailureKind =
  | 'invalid-token'
  | 'unverified-email'
  | 'email-mismatch'
  | 'forbidden'
  | 'conflict'
  | 'unavailable';

export function classifyGuestOrderClaimError(error: unknown): GuestOrderClaimFailureKind {
  if (error instanceof ApiError) {
    const reason = conversionFailureReason(error.details);
    if (reason === 'invalid_guest_session') return 'invalid-token';
    if (reason === 'email_unverified') return 'unverified-email';
    if (reason === 'contact_email_mismatch') return 'email-mismatch';
    if (reason === 'conversion_forbidden') return 'forbidden';
    if (reason === 'conversion_conflict') return 'conflict';

    if (error.isUnauthorized) {
      return error.message.toLowerCase().includes('cart session')
        ? 'invalid-token'
        : 'unavailable';
    }
    if (error.isForbidden) return 'forbidden';
    if (error.status === 409) return 'conflict';
  }
  return 'unavailable';
}

function conversionFailureReason(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const parsed = GuestConversionFailureReasonSchema.safeParse(
    (details as Record<string, unknown>).reason,
  );
  return parsed.success ? parsed.data : null;
}

/** Aggregate result of a bounded order-claim run (one logical attempt). */
export interface GuestOrderClaimOutcome {
  /** `claimed` when at least one invocation transferred ownership. */
  status: 'claimed' | 'noop';
  /** Orders transferred to the account across this whole run. */
  claimedOrderCount: number;
  /** Orders proven by prior successful claim evidence for the same account and guest session. */
  alreadyClaimedOrderCount: number;
  /** Eligible orders still unclaimed because the fixed batch bound stopped the run. */
  remainingEligibleCount: number;
  /** True when the iteration cap stopped the run while eligible orders remain. */
  truncated: boolean;
  /** Most recent audit reference, for support correlation. */
  claimReference: string;
}

/**
 * Claims guest orders in a bounded loop.
 *
 * @remarks
 * The server transfers at most `boundedClaimLimit` orders per invocation.
 * Because each invocation is atomic and idempotent, repeating immediately is
 * safe; the loop stops as soon as nothing remains, when an invocation claims
 * nothing (defensive, avoids unbounded loops), or when the iteration cap is
 * reached. A capped run reports `truncated` truthfully instead of pretending
 * completion.
 */
export async function claimGuestOrdersBounded(
  guestToken: string,
  signal?: AbortSignal,
  maxIterations = 5,
): Promise<GuestOrderClaimOutcome> {
  let claimedOrderCount = 0;
  let alreadyClaimedOrderCount: number;
  let remainingEligibleCount: number;
  let claimReference: string;
  let iterations = 0;
  let lastClaimed: number;

  do {
    const response = await claimGuestOrders(guestToken, signal);
    lastClaimed = response.claimedOrderCount;
    claimedOrderCount += response.claimedOrderCount;
    alreadyClaimedOrderCount = response.alreadyClaimedOrderIds.length;
    remainingEligibleCount = response.remainingEligibleCount;
    claimReference = response.claimReference;
    iterations += 1;
  } while (
    remainingEligibleCount > 0 &&
    lastClaimed > 0 &&
    iterations < maxIterations &&
    !signal?.aborted
  );

  return {
    status: claimedOrderCount > 0 ? 'claimed' : 'noop',
    claimedOrderCount,
    alreadyClaimedOrderCount,
    remainingEligibleCount,
    truncated: remainingEligibleCount > 0,
    claimReference,
  };
}

// ---------------------------------------------------------------------------
// Reactive claim-attempt state.
//
// The conversion effects and the account/orders surfaces share this small
// store so an attempt is visible everywhere and runs exactly once per
// auth/browser transition. State is deliberately memory-only: the same guest
// token can accumulate new guest orders after a sign-out, so a persisted
// completion marker would wrongly suppress a later legitimate claim. A fresh
// page load re-attempts once, which is safe because the backend is bounded,
// atomic, and idempotent (replays return noop evidence).
// ---------------------------------------------------------------------------

export type GuestOrderClaimPhase = 'required' | 'in-flight' | 'succeeded' | 'failed';

export interface GuestOrderClaimRecord {
  phase: GuestOrderClaimPhase;
  outcome?: GuestOrderClaimOutcome;
  failure?: GuestOrderClaimFailureKind;
}

const claimRecords = new Map<string, GuestOrderClaimRecord>();
let claimStateVersion = 0;
const claimListeners = new Set<() => void>();

function claimKey(accountId: string, token: string): string {
  return `${accountId}:${token}`;
}

function notifyClaimListeners(): void {
  claimStateVersion += 1;
  for (const listener of claimListeners) listener();
}

/** Subscribes to claim-attempt state changes (useSyncExternalStore). */
export function subscribeGuestClaimState(listener: () => void): () => void {
  claimListeners.add(listener);
  return () => claimListeners.delete(listener);
}

/** Monotonic version for useSyncExternalStore snapshot invalidation. */
export function guestClaimStateVersion(): number {
  return claimStateVersion;
}

/** Resolves the current claim phase for one account+token pair. */
export function guestOrderClaimPhase(accountId: string, token: string): GuestOrderClaimPhase {
  return claimRecords.get(claimKey(accountId, token))?.phase ?? 'required';
}

/** Reads the full claim record for surfaces that render outcomes. */
export function guestOrderClaimRecord(
  accountId: string,
  token: string,
): GuestOrderClaimRecord | null {
  return claimRecords.get(claimKey(accountId, token)) ?? null;
}

/** Marks a claim attempt started. Returns false when one is already in flight. */
export function beginGuestOrderClaim(accountId: string, token: string): boolean {
  const key = claimKey(accountId, token);
  if (claimRecords.get(key)?.phase === 'in-flight') return false;
  claimRecords.set(key, { phase: 'in-flight' });
  notifyClaimListeners();
  return true;
}

/** Settles a successful claim run. */
export function settleGuestOrderClaimSucceeded(
  accountId: string,
  token: string,
  outcome: GuestOrderClaimOutcome,
): void {
  claimRecords.set(claimKey(accountId, token), { phase: 'succeeded', outcome });
  notifyClaimListeners();
}

/** Settles a failed claim attempt for this browser session only. */
export function settleGuestOrderClaimFailed(
  accountId: string,
  token: string,
  failure: GuestOrderClaimFailureKind,
): void {
  claimRecords.set(claimKey(accountId, token), { phase: 'failed', failure });
  notifyClaimListeners();
}

/** Test hook: clears all in-memory conversion state (not persisted markers). */
export function resetGuestConversionMemoryState(): void {
  claimRecords.clear();
  notifyClaimListeners();
}
