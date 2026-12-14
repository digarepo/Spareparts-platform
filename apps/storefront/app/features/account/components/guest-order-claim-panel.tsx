import { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Info, LoaderCircle } from 'lucide-react';

import { Button } from '@spareparts/ui/components/ui/button';

import { useCustomer } from '../../../lib/auth/customer-context';
import { peekCartSessionToken } from '../../../lib/cart/server-cart';
import {
  guestClaimStateVersion,
  guestOrderClaimPhase,
  guestOrderClaimRecord,
  subscribeGuestClaimState,
  type GuestOrderClaimFailureKind,
} from '../../../lib/customer/guest-conversion';
import { runGuestOrderClaimAttempt } from '../../../lib/customer/guest-conversion-effects';
import { ROUTES } from '../../../shell/nav';

function failureCopy(kind: GuestOrderClaimFailureKind): { body: string; retryable: boolean } {
  switch (kind) {
    case 'invalid-token':
      return {
        body: 'The guest session on this browser has expired, so orders placed as a guest can no longer be linked from here. If you are missing an order, contact support with your order confirmation.',
        retryable: false,
      };
    case 'unverified-email':
      return {
        body: 'Verify your email before guest orders can be added to your account.',
        retryable: false,
      };
    case 'email-mismatch':
      return {
        body: 'Orders placed as a guest on this browser used a different email address at checkout. Orders can only be added to the account whose verified email matches the checkout email.',
        retryable: false,
      };
    case 'forbidden':
      return {
        body: 'These guest orders cannot be added to this account.',
        retryable: false,
      };
    case 'conflict':
      return {
        body: 'We could not finish linking guest orders because something changed while linking. Try again.',
        retryable: true,
      };
    default:
      return {
        body: 'We could not check for guest orders right now. Try again.',
        retryable: true,
      };
  }
}

/**
 * Guest order linking status for the order history surface.
 *
 * @remarks
 * Truthful by construction: the client cannot know whether guest orders
 * exist until the backend claim attempt answers, and the backend fails
 * closed unless the account email is verified, matches the checkout contact
 * email, and the guest possession token is valid. Copy therefore stays
 * conditional before the attempt and mirrors the exact outcome after it.
 */
export function GuestOrderClaimPanel() {
  const queryClient = useQueryClient();
  const { isAuthenticated, session } = useCustomer();
  const [retrying, setRetrying] = useState(false);

  useSyncExternalStore(subscribeGuestClaimState, guestClaimStateVersion, () => 0);

  if (!isAuthenticated || !session) return null;
  const token = peekCartSessionToken();
  if (!token) return null;

  const accountId = session.accountId;
  const phase = guestOrderClaimPhase(accountId, token);
  const record = guestOrderClaimRecord(accountId, token);

  // Verification is the hard backend gate: without it the claim always
  // fails closed, so the honest action is explaining the requirement.
  if (session.emailVerified !== true) {
    return (
      <section
        aria-labelledby="guest-order-claim-title"
        className="flex items-start gap-3 rounded-xl border border-border bg-card p-4"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Info className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="guest-order-claim-title" className="text-sm font-medium text-foreground">
            Ordered as a guest before?
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Orders placed as a guest on this browser can be added to your account after you verify
            your email, as long as the checkout used the same email address. Verification is how we
            confirm those orders belong to you.
          </p>
          <Button asChild variant="outline" size="sm" className="text-sm mt-3 min-h-11 sm:min-h-9">
            <Link to={ROUTES.account}>Go to account verification</Link>
          </Button>
        </div>
      </section>
    );
  }

  if (phase === 'in-flight' || phase === 'required') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
        Checking for orders you placed as a guest on this browser…
      </p>
    );
  }

  if (phase === 'failed' && record?.failure) {
    const copy = failureCopy(record.failure);
    return (
      <section
        aria-labelledby="guest-order-claim-title"
        className="rounded-xl border border-warning/50 bg-warning/10 p-4"
      >
        <h2 id="guest-order-claim-title" className="text-sm font-medium text-foreground">
          Guest orders on this browser
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{copy.body}</p>
        {copy.retryable ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-sm mt-3 min-h-11 sm:min-h-9"
            disabled={retrying}
            aria-busy={retrying}
            onClick={() => {
              if (retrying) return;
              setRetrying(true);
              void runGuestOrderClaimAttempt(accountId, token, queryClient).finally(() =>
                setRetrying(false),
              );
            }}
          >
            {retrying ? (
              <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
            ) : null}
            {retrying ? 'Checking…' : 'Try again'}
          </Button>
        ) : null}
      </section>
    );
  }

  // A truncated run means the server batch bound stopped early with eligible
  // orders still unclaimed. Offer the continuation honestly instead of
  // pretending the transfer finished.
  if (phase === 'succeeded' && record?.outcome?.truncated) {
    return (
      <section
        aria-labelledby="guest-order-claim-title"
        className="rounded-xl border border-warning/50 bg-warning/10 p-4"
      >
        <h2 id="guest-order-claim-title" className="text-sm font-medium text-foreground">
          More guest orders can still be linked
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {record.outcome.claimedOrderCount}{' '}
          {record.outcome.claimedOrderCount === 1 ? 'order has' : 'orders have'} been added to your
          account so far, and at least {record.outcome.remainingEligibleCount} more{' '}
          {record.outcome.remainingEligibleCount === 1 ? 'is' : 'are'} still waiting.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="text-sm mt-3 min-h-11 sm:min-h-9"
          disabled={retrying}
          aria-busy={retrying}
          onClick={() => {
            if (retrying) return;
            setRetrying(true);
            void runGuestOrderClaimAttempt(accountId, token, queryClient).finally(() =>
              setRetrying(false),
            );
          }}
        >
          {retrying ? (
            <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
          ) : null}
          {retrying ? 'Linking orders…' : 'Continue linking orders'}
        </Button>
      </section>
    );
  }

  // Claimed orders simply appear in the history list; a genuine noop means
  // there is nothing to surface.
  return null;
}
