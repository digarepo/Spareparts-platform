import { useEffect, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';

import { toast } from '@spareparts/ui/components/ui/sonner';

import { useCustomer } from '../auth/customer-context';
import { useCart, type AbsorbableServerLine } from '../cart/cart-context';
import {
  beginGuestCartMerge,
  guestCartMergePhase,
  resetGuestCartMergeState,
  settleGuestCartMergeFailed,
  settleGuestCartMergeSucceeded,
} from '../cart/guest-merge-state';
import { fetchServerCart, peekCartSessionToken } from '../cart/server-cart';
import type { ServerCartView } from '../contracts/cart.views';
import {
  beginGuestOrderClaim,
  claimGuestOrdersBounded,
  classifyGuestOrderClaimError,
  guestOrderClaimPhase,
  mergeGuestCart,
  resetGuestConversionMemoryState,
  settleGuestOrderClaimFailed,
  settleGuestOrderClaimSucceeded,
  type GuestOrderClaimOutcome,
} from './guest-conversion';
import { clearGuestCheckoutContinuity } from './guest-order-continuity';

/**
 * Guest-to-account conversion orchestration (Phase D).
 *
 * @remarks
 * - Exactly one automatic cart-merge and one automatic order-claim attempt
 *   run per auth/browser transition, only while authenticated, only when a
 *   valid guest possession token exists in this browser.
 * - Fail-safe: a failed merge never clears or rewrites local guest cart
 *   lines; the ordinary signed-in sync simply resumes. A successful merge
 *   is reflected into local intent from the authoritative server cart
 *   before the sync gate opens, so the full-replacement sync can never
 *   destroy merged content.
 * - Order claiming is verification-gated by the backend; the automatic
 *   attempt only fires when the session already carries a verified email.
 *   Everything is idempotent server-side, so a fresh browser transition may
 *   safely re-attempt once.
 */

/** Flattens the authoritative server cart view into absorbable lines. */
export function flattenServerCartLines(cart: ServerCartView): AbsorbableServerLine[] {
  const lines: AbsorbableServerLine[] = [];
  for (const tenantCart of cart.carts) {
    for (const item of tenantCart.items) {
      const unitPrice = Number(item.unitPrice);
      if (Number.isNaN(unitPrice)) continue;
      lines.push({
        tenantId: tenantCart.tenantId,
        ...(tenantCart.tenantName ? { tenantName: tenantCart.tenantName } : {}),
        catalogVariantId: item.variantId,
        productName: item.productName,
        variantName: item.variantName,
        quantity: item.quantity,
        unitPrice,
      });
    }
  }
  return lines;
}

/** Invalidates every order-adjacent query so claimed orders surface. */
function invalidateOrderQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({
    predicate: (query) =>
      query.queryKey[0] === 'sf' &&
      (query.queryKey[1] === 'orders' ||
        query.queryKey[1] === 'order' ||
        query.queryKey[1] === 'notifications'),
  });
}

/**
 * Runs one bounded order-claim attempt, settles shared state, invalidates
 * order queries, and reports honestly. Shared by the automatic effect and
 * the explicit retry surfaces.
 */
export async function runGuestOrderClaimAttempt(
  accountId: string,
  token: string,
  queryClient: QueryClient,
): Promise<GuestOrderClaimOutcome | null> {
  if (!beginGuestOrderClaim(accountId, token)) return null;
  try {
    const outcome = await claimGuestOrdersBounded(token);
    settleGuestOrderClaimSucceeded(accountId, token, outcome);
    if (!outcome.truncated) {
      // Nothing remains that this account can claim from the guest session,
      // so the post-checkout continuity record has served its purpose.
      clearGuestCheckoutContinuity();
    }
    if (outcome.claimedOrderCount > 0) {
      invalidateOrderQueries(queryClient);
      if (outcome.truncated) {
        toast.success(
          `${outcome.claimedOrderCount} guest ${outcome.claimedOrderCount === 1 ? 'order was' : 'orders were'} added to your account. More orders are still being linked.`,
        );
      } else {
        toast.success(
          outcome.claimedOrderCount === 1
            ? 'Your guest order was added to your account.'
            : `${outcome.claimedOrderCount} guest orders were added to your account.`,
        );
      }
    }
    return outcome;
  } catch (error) {
    settleGuestOrderClaimFailed(accountId, token, classifyGuestOrderClaimError(error));
    return null;
  }
}

function useGuestCartMergeEffect() {
  const { status, isAuthenticated, session } = useCustomer();
  const { hydrated, absorbServerCartLines } = useCart();
  const accountId = session?.accountId ?? null;

  // Keep a live mirror of the auth state so async continuations can tell
  // whether the transition they belong to is still active.
  const authRef = useRef({ isAuthenticated, accountId });
  authRef.current = { isAuthenticated, accountId };

  useEffect(() => {
    if (!isAuthenticated || !accountId || !hydrated) return;
    const token = peekCartSessionToken();
    if (!token) return;
    if (guestCartMergePhase(accountId, token) !== 'required') return;
    if (!beginGuestCartMerge(accountId, token)) return;

    void (async () => {
      try {
        const result = await mergeGuestCart(token);

        // Reflect the authoritative merged cart into local intent before
        // the sync gate opens. Without this, the next full-replacement sync
        // would overwrite the merged server cart with pre-merge local lines.
        let absorbed = false;
        const stillOwnsTransition = () =>
          authRef.current.isAuthenticated && authRef.current.accountId === accountId;
        try {
          const cart = await fetchServerCart();
          if (stillOwnsTransition()) {
            absorbServerCartLines(flattenServerCartLines(cart));
            absorbed = true;
          }
        } catch {
          // The merge itself succeeded server-side; absorption is a
          // best-effort local reflection and its failure never undoes it.
        }

        settleGuestCartMergeSucceeded(accountId, token, {
          requiresValidation: result.requiresValidation,
          absorbed,
        });

        if (!stillOwnsTransition()) return;
        if (result.status === 'merged' && result.requiresValidation) {
          toast.warning(
            'Your guest cart was combined with your account cart. Review item prices before checkout.',
          );
        } else if (result.status === 'merged') {
          toast.success('Your guest cart items were added to your account cart.');
        }
      } catch {
        // Fail-safe: local guest lines are untouched and the ordinary
        // signed-in sync behavior resumes unchanged. No automatic retry
        // within this transition, so failure can never loop.
        settleGuestCartMergeFailed(accountId, token);
      }
    })();
  }, [isAuthenticated, accountId, hydrated, absorbServerCartLines]);

  // Re-arm exactly one attempt per transition: records represent a finished
  // transition and are meaningless once signed out, because the same guest
  // token may accumulate new cart content before the next sign-in.
  useEffect(() => {
    if (status === 'unauthenticated') resetGuestCartMergeState();
  }, [status]);
}

function useGuestOrderClaimEffect() {
  const queryClient = useQueryClient();
  const { status, isAuthenticated, session } = useCustomer();
  const accountId = session?.accountId ?? null;
  const emailVerified = session?.emailVerified === true;

  useEffect(() => {
    // The backend requires a verified identity email matching the checkout
    // contact email. Without verification the attempt is guaranteed to fail
    // closed, so the automatic attempt waits for a verified session; the
    // orders surface explains the requirement instead.
    if (!isAuthenticated || !accountId || !emailVerified) return;
    const token = peekCartSessionToken();
    if (!token) return;
    if (guestOrderClaimPhase(accountId, token) !== 'required') return;
    void runGuestOrderClaimAttempt(accountId, token, queryClient);
  }, [isAuthenticated, accountId, emailVerified, queryClient]);

  useEffect(() => {
    if (status === 'unauthenticated') resetGuestConversionMemoryState();
  }, [status]);
}

/**
 * Mounts the conversion orchestration once for the app. Renders nothing.
 * Must live inside both the customer and cart providers.
 */
export function GuestConversionEffects(): null {
  useGuestCartMergeEffect();
  useGuestOrderClaimEffect();
  return null;
}
