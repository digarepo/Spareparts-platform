import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';

import { Button } from '@spareparts/ui';
import { normalizeApiError } from '../../../lib/api';
import {
  fetchOrderPayments,
  initiatePayment,
  paymentAttemptKey,
} from '../../../lib/payment/payment-client';
import { readPaymentCheckoutContext } from '../../../lib/payment/payment-checkout-context';
import {
  canRetryPayment,
  hasUncertainOutcome,
  latestPayment,
  paymentStatusMessage,
} from '../../../lib/payment/payment-recovery';
import { AppErrorState } from '../../../shared/components/app-error-state';
import { ROUTES } from '../../../shell/nav';
import { StatusPill } from '../../../shared/components/status-pill';

/**
 * Customer-safe payment state and recovery actions for one order obligation.
 *
 * @remarks
 * - Payment status is displayed as payment truth only; it never mutates or
 *   interprets order status.
 * - Retry is offered only after a definitive non-success terminal payment
 *   outcome. Timeout/unknown outcomes are explicitly not blindly retried.
 * - Raw provider payloads and payment-method details are never rendered.
 */
export function PaymentRecoveryPanel({
  orderId,
  redirectOnFailure = false,
  failureOrderIds,
}: {
  orderId: string;
  redirectOnFailure?: boolean;
  failureOrderIds?: string[];
}) {
  const navigate = useNavigate();
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<unknown>(null);
  const [fallback, setFallback] =
    useState<ReturnType<typeof readPaymentCheckoutContext>>(undefined);

  useEffect(() => {
    setFallback(readPaymentCheckoutContext(orderId));
  }, [orderId]);
  const query = useQuery({
    queryKey: ['sf', 'order-payments', orderId],
    queryFn: () => fetchOrderPayments(orderId),
    refetchInterval: 5000,
  });

  const payment = latestPayment(query.data?.payments ?? []);
  const method = payment?.method ?? fallback?.method;
  const tenantId = payment?.tenantId ?? fallback?.tenantId;
  const latestAttempt = payment?.attempts[0];
  const uncertain = hasUncertainOutcome(payment);
  const retryable = Boolean(method && tenantId && canRetryPayment(payment) && !uncertain);

  useEffect(() => {
    if (!redirectOnFailure || payment?.status !== 'failed') return;
    const ids = failureOrderIds?.length ? failureOrderIds : [orderId];
    const query = `orders=${encodeURIComponent(ids.join(','))}&payment=1`;
    void navigate(`${ROUTES.checkoutFailure}?${query}`, { replace: true });
  }, [redirectOnFailure, payment?.status, failureOrderIds, orderId, navigate]);

  if (query.isError) {
    return <AppErrorState error={query.error} title="Payment status unavailable" />;
  }

  const retry = async () => {
    if (!method || !tenantId || retrying) return;
    setRetryError(null);
    setRetrying(true);
    try {
      const key = paymentAttemptKey(globalThis.crypto.randomUUID(), orderId);
      await initiatePayment({ orderId, tenantId, method, idempotencyKey: key });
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
          <h2 className="text-sm font-semibold text-foreground">Payment for order</h2>
          <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{orderId}</p>
        </div>
        {payment ? (
          <StatusPill status={payment.status} />
        ) : (
          <StatusPill status="pending" label="not started" />
        )}
      </div>

      <p className="mt-3 text-sm text-muted-foreground">{paymentStatusMessage(payment)}</p>

      {latestAttempt?.failureReason && payment?.status === 'failed' && (
        <p className="mt-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {latestAttempt.failureReason}
        </p>
      )}

      {uncertain && (
        <p className="mt-2 rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">
          The provider did not confirm a final outcome. Wait for reconciliation instead of paying
          again.
        </p>
      )}

      {latestAttempt?.clientAction?.type === 'instructions' &&
        latestAttempt.clientAction.instructions &&
        payment &&
        ['pending', 'processing'].includes(payment.status) && (
          <p className="mt-2 rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
            {latestAttempt.clientAction.instructions}
          </p>
        )}

      {latestAttempt?.clientAction?.type === 'redirect' && latestAttempt.clientAction.url && (
        <Button asChild size="sm" className="mt-3">
          <a href={latestAttempt.clientAction.url}>Continue payment</a>
        </Button>
      )}

      {retryable && (
        <Button size="sm" variant="outline" className="mt-3" disabled={retrying} onClick={retry}>
          {retrying ? 'Starting payment…' : payment ? 'Retry payment' : 'Start payment'}
        </Button>
      )}
      {!retryable && !payment && query.isPending && (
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
