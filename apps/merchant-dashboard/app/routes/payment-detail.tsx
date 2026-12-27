/** Tenant payment detail: privacy-safe payment state and attempt history. */

import { Link, useParams } from 'react-router';
import { Badge } from '@spareparts/ui/components/ui/badge';
import {
  CopyableId,
  DetailItem,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
  MerchantButton,
} from '../components/page';
import { formatDateTime, formatMoney } from '../lib/format';
import { getMerchantRouteMeta } from '../lib/navigation';
import { formatStatusLabel, statusVariant } from '../lib/status';
import { AppErrorState } from '../components/states/app-error-state';
import { DegradedDataBanner } from '../components/states/degraded-data-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { useMerchantPaymentQuery } from '../lib/payments';

export function meta() {
  return getMerchantRouteMeta('payment-detail');
}

export default function PaymentDetailRoute() {
  const { paymentId = '' } = useParams();
  const query = useMerchantPaymentQuery(paymentId);
  const detailDegradation = evaluateAdminDataDegradation(query.error, Boolean(query.data));
  const payment = query.data;

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Payment detail"
        description="Payment outcome and attempt history. Method types are shown; account details and customer information are never shown."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      {query.isPending && !payment ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading payment detail.
        </div>
      ) : null}
      {query.isError && detailDegradation.mode !== 'stale' ? (
        <AppErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          title="Payment detail is unavailable"
          description="Unverified information is not shown."
        />
      ) : null}
      {detailDegradation.mode === 'stale' ? (
        <DegradedDataBanner
          kind="stale"
          description="The latest refresh failed. The information below was verified earlier and remains visible only with this warning."
          correlationId={detailDegradation.view.correlationId}
          staleAt={query.dataUpdatedAt ? new Date(query.dataUpdatedAt).toISOString() : undefined}
          staleLabel={query.dataUpdatedAt ? formatDateTime(query.dataUpdatedAt) : undefined}
          action={
            <MerchantButton type="button" onClick={() => void query.refetch()}>
              Try again
            </MerchantButton>
          }
        />
      ) : null}
      {payment && detailDegradation.mode !== 'hidden' ? (
        <>
          <MerchantSection title="Payment summary">
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-2xl font-semibold tabular-nums">
                {formatMoney(
                  (payment.amount.amountMinor / 100).toFixed(2),
                  payment.amount.currency,
                )}
              </p>
              <Badge variant={statusVariant(payment.status)}>
                {formatStatusLabel(payment.status)}
              </Badge>
              <Link
                className="text-sm font-medium text-primary underline underline-offset-2"
                to={`/orders/${payment.orderId}`}
              >
                {`Order ${payment.orderId.slice(-6).toUpperCase()}`}
              </Link>
            </div>
            <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DetailItem
                label="Method"
                value={payment.method ? formatStatusLabel(payment.method) : 'Not recorded'}
              />
              <DetailItem label="Provider" value={payment.provider} />
              <DetailItem label="Created" value={formatDateTime(payment.createdAt)} />
              <DetailItem label="Updated" value={formatDateTime(payment.updatedAt)} />
              <DetailItem
                label="Payment ID"
                value={<CopyableId value={payment.id} label="Payment ID" />}
              />
              <DetailItem
                label="Order reference"
                value={<CopyableId value={payment.orderId} label="Order ID" />}
              />
            </dl>
          </MerchantSection>
          <MerchantSection title="Attempts">
            <p className="mb-3 text-xs text-muted-foreground">
              Each attempt is one try within this payment. The payment status above is the
              outcome for the order.
            </p>
            {payment.attempts.length === 0 ? (
              <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
                No payment attempts are recorded for this payment.
              </p>
            ) : null}
            <ol className="space-y-2">
              {payment.attempts.map((attempt, index) => (
                <li
                  key={attempt.id}
                  className="rounded-xl border border-border bg-card p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">
                      {index === 0 ? 'Latest attempt' : `Attempt ${payment.attempts.length - index}`}
                    </p>
                    <Badge variant={statusVariant(attempt.status)}>
                      {formatStatusLabel(attempt.status)}
                    </Badge>
                  </div>
                  <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-muted-foreground">Started</dt>
                      <dd className="mt-0.5">{formatDateTime(attempt.createdAt)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Completed</dt>
                      <dd className="mt-0.5">
                        {attempt.completedAt
                          ? formatDateTime(attempt.completedAt)
                          : 'Not completed'}
                      </dd>
                    </div>
                  </dl>
                  {attempt.failureReason ? (
                    <p className="mt-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs">
                      {attempt.failureReason}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          </MerchantSection>
        </>
      ) : null}
    </MerchantPage>
  );
}
