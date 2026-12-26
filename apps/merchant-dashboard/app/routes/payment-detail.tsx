/** Tenant payment detail: privacy-safe payment state and attempt history. */

import { Link, useParams } from 'react-router';
import { Badge } from '@spareparts/ui/components/ui/badge';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@spareparts/ui/components/ui/table';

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
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DetailItem
                label="Payment ID"
                value={<CopyableId value={payment.id} label="Payment ID" />}
              />
              <DetailItem
                label="Order"
                value={
                  <span className="inline-flex items-center gap-2">
                    <CopyableId value={payment.orderId} label="Order ID" />
                    <Link
                      className="text-xs text-primary underline underline-offset-2"
                      to={`/orders/${payment.orderId}`}
                    >
                      View order
                    </Link>
                  </span>
                }
              />
              <DetailItem
                label="Status"
                value={
                  <Badge variant={statusVariant(payment.status)}>
                    {formatStatusLabel(payment.status)}
                  </Badge>
                }
              />
              <DetailItem
                label="Method"
                value={payment.method ? formatStatusLabel(payment.method) : 'Not recorded'}
              />
              <DetailItem
                label="Amount"
                value={formatMoney(
                  (payment.amount.amountMinor / 100).toFixed(2),
                  payment.amount.currency,
                )}
              />
              <DetailItem label="Provider" value={payment.provider} />
              <DetailItem label="Created" value={formatDateTime(payment.createdAt)} />
              <DetailItem label="Updated" value={formatDateTime(payment.updatedAt)} />
            </dl>
          </MerchantSection>
          <MerchantSection title="Attempts">
            <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
              <Table className="text-xs">
                <TableCaption className="sr-only">Payment attempts</TableCaption>
                <TableHeader className="bg-muted/45">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Attempt</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Failure reason</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead>Completed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payment.attempts.map((attempt) => (
                    <TableRow key={attempt.id}>
                      <TableCell className="font-medium">
                        <CopyableId value={attempt.id} label="Attempt ID" />
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusVariant(attempt.status)}>
                          {formatStatusLabel(attempt.status)}
                        </Badge>
                      </TableCell>
                      <TableCell>{attempt.failureReason ?? 'Not available'}</TableCell>
                      <TableCell>{formatDateTime(attempt.createdAt)}</TableCell>
                      <TableCell>
                        {attempt.completedAt
                          ? formatDateTime(attempt.completedAt)
                          : 'Not completed'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </MerchantSection>
        </>
      ) : null}
    </MerchantPage>
  );
}
