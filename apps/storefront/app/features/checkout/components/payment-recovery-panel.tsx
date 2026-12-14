import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';

import { Button } from '@spareparts/ui/components/ui/button';
import { normalizeApiError } from '../../../lib/api';
import {
  fetchOrderPaymentSessions,
  initiatePaymentSession,
} from '../../../lib/payment/payment-client';
import type { PaymentMethodView } from '../../../lib/contracts/payment.views';
import { readPaymentCheckoutContext } from '../../../lib/payment/payment-checkout-context';
import {
  canRetryPaymentSession,
  latestPaymentSession,
  paymentSessionStatusMessage,
} from '../../../lib/payment/payment-recovery';
import { AppErrorState } from '../../../shared/components/app-error-state';
import { ROUTES } from '../../../shell/nav';
import { StatusPill } from '../../../shared/components/status-pill';

/**
 * Customer-safe payment-session recovery for one checkout obligation group.
 *
 * @remarks
 * - One panel represents the customer-facing pay-once session, even when the
 *   checkout produced multiple per-seller order records.
 * - Tenant splits remain server-side financial truth and are never pooled or
 *   reinterpreted in the browser.
 * - Processing/uncertain sessions are not retried blindly; terminal failure
 *   creates a fresh session with a fresh idempotency key.
 */
export function PaymentRecoveryPanel({
  orderIds,
  redirectOnFailure = false,
  method: methodHint,
}: {
  orderIds: string[];
  redirectOnFailure?: boolean;
  method?: PaymentMethodView;
}) {
  const navigate = useNavigate();
  const primaryOrderId = orderIds[0];
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<unknown>(null);
  const [fallback, setFallback] =
    useState<ReturnType<typeof readPaymentCheckoutContext>>(undefined);

  useEffect(() => {
    if (primaryOrderId) setFallback(readPaymentCheckoutContext(primaryOrderId));
  }, [primaryOrderId]);

  const query = useQuery({
    queryKey: ['sf', 'order-payment-sessions', primaryOrderId],
    queryFn: () => fetchOrderPaymentSessions(primaryOrderId as string),
    enabled: Boolean(primaryOrderId),
    refetchInterval: 5000,
  });

  const coveringSession = (query.data?.sessions ?? []).find((candidate) =>
    orderIds.every((orderId) => candidate.orderIds.includes(orderId)),
  );
  const session = coveringSession ?? latestPaymentSession(query.data?.sessions ?? []);
  // Account surfaces may render this panel for only one order from a larger
  // checkout. Once authoritative session state is available, preserve the
  // original pay-once obligation group for display and retry instead of
  // silently narrowing recovery to that single order.
  const recoveryOrderIds = session?.orderIds ?? orderIds;
  const method = session?.method ?? fallback?.method ?? methodHint;
  const retryable = Boolean(
    method && recoveryOrderIds.length > 0 && canRetryPaymentSession(session),
  );

  useEffect(() => {
    if (!redirectOnFailure || session?.status !== 'failed') return;
    const queryString = `orders=${encodeURIComponent(recoveryOrderIds.join(','))}&payment=1`;
    void navigate(`${ROUTES.checkoutFailure}?${queryString}`, { replace: true });
  }, [redirectOnFailure, session?.status, recoveryOrderIds, navigate]);

  if (!primaryOrderId) return null;
  if (query.isError) {
    return (
      <AppErrorState
        error={query.error}
        title="Payment status unavailable"
        onRetry={() => void query.refetch()}
      />
    );
  }

  const retry = async () => {
    if (!method || retrying) return;
    setRetryError(null);
    setRetrying(true);
    try {
      // A missing session means the initial initiation may not have reached the
      // server, so the original key is safe to reuse. A terminal failed session
      // is a new financial intent and requires a fresh key.
      const idempotencyKey = session
        ? `pay-session-${globalThis.crypto.randomUUID()}`
        : (fallback?.sessionKey ?? `pay-session-${globalThis.crypto.randomUUID()}`);
      await initiatePaymentSession({ orderIds: recoveryOrderIds, method, idempotencyKey });
      await query.refetch();
    } catch (error) {
      setRetryError(normalizeApiError(error));
    } finally {
      setRetrying(false);
    }
  };

  return (
    <section className="rounded-lg border border-border bg-card p-4 text-left">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">
            {recoveryOrderIds.length > 1 ? 'Payment for your orders' : 'Payment for your order'}
          </h2>
          <div className="mt-0.5 flex flex-col gap-0.5">
            {recoveryOrderIds.map((orderId) => (
              <p key={orderId} className="truncate font-mono text-xs text-muted-foreground">
                {orderId}
              </p>
            ))}
          </div>
        </div>
        {session ? (
          <StatusPill status={session.status} />
        ) : (
          <StatusPill status="pending" label="not started" />
        )}
      </div>

      <p className="mt-3 text-sm text-muted-foreground">{paymentSessionStatusMessage(session)}</p>

      {session?.failureReason && session.status === 'failed' && (
        <p className="mt-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {session.failureReason}
        </p>
      )}

      {session && ['pending', 'processing', 'authorized', 'held'].includes(session.status) && (
        <p className="mt-2 rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">
          The provider has not confirmed a final outcome yet. Wait for reconciliation instead of
          paying again.
        </p>
      )}

      {session?.clientAction?.type === 'instructions' &&
        session.clientAction.instructions &&
        ['pending', 'processing'].includes(session.status) && (
          <p className="mt-2 rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
            {session.clientAction.instructions}
          </p>
        )}

      {session?.clientAction?.type === 'redirect' && session.clientAction.url && (
        <Button asChild size="sm" className="text-sm mt-3">
          <a href={session.clientAction.url} rel="noopener noreferrer">
            Continue payment
          </a>
        </Button>
      )}

      {retryable && (
        <Button
          size="sm"
          variant="outline"
          className="text-sm mt-3"
          disabled={retrying}
          onClick={retry}
        >
          {retrying ? 'Starting payment…' : session ? 'Retry payment' : 'Start payment'}
        </Button>
      )}
      {!retryable && !session && query.isPending && (
        <p className="mt-2 text-xs text-muted-foreground">Loading payment status…</p>
      )}
      {retryError !== null && (
        <div className="mt-3">
          <AppErrorState error={retryError} title="Could not start payment" />
        </div>
      )}
    </section>
  );
}
