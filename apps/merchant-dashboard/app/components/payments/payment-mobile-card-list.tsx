/**
 * Mobile payment outcomes card list.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/payments` below the desktop table
 *   breakpoint.
 * - **Authority:** payment facts come from the tenant payment list contract
 *   only; customer identity and account details are never shown.
 * - **Invariants:** rows lead with amount, status, readable order reference,
 *   method and time; failure reasons appear only when a failure exists;
 *   repeated payment episodes on one order are distinguished from
 *   independent order outcomes; internal identifiers stay out of the
 *   primary view.
 */

import { Link } from 'react-router';

import { ChevronRight, SearchX, Wallet } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import type {
  TenantPaymentListItem,
  TenantPaymentListResponse,
} from '@spareparts/contracts/payments';

import { formatMoney } from '../../lib/format';
import { formatStatusLabel, statusVariant } from '../../lib/status';

export interface PaymentMobileCardListProps {
  /** Payment page data. */
  data: TenantPaymentListResponse | undefined;
  /** Whether the first page is loading. */
  isPending: boolean;
  /** Whether the query errored. */
  isError: boolean;
  /** Whether any filter is active. */
  hasActiveFilters: boolean;
  /** Retry handler for error recovery. */
  onRetry: () => void;
}

function paymentAmount(amount: { amountMinor: number; currency: string }): string | undefined {
  return formatMoney((amount.amountMinor / 100).toFixed(2), amount.currency);
}

function PaymentMobileCard({ payment }: { payment: TenantPaymentListItem }) {
  const orderRef = payment.orderId.slice(-6).toUpperCase();
  const repeated = payment.orderPaymentCount > 1;

  return (
    <li>
      <Link
        to={`/payments/${payment.id}`}
        className="block rounded-xl border border-border bg-card p-4 outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="text-lg font-semibold tabular-nums">{paymentAmount(payment.amount)}</span>
          <Badge variant={statusVariant(payment.status)} className="flex-none">
            {formatStatusLabel(payment.status)}
          </Badge>
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{`Order ${orderRef}`}</span>
          <span aria-hidden="true">·</span>
          <span>{payment.method ? formatStatusLabel(payment.method) : 'Method not recorded'}</span>
          <span aria-hidden="true">·</span>
          <ActivityTimestamp value={payment.createdAt} />
        </span>
        {repeated ? (
          <span className="mt-1.5 block text-xs text-muted-foreground">
            {`One of ${payment.orderPaymentCount} payments for this order`}
          </span>
        ) : null}
        {payment.latestFailureReason ? (
          <span className="mt-2 block rounded-lg bg-destructive/10 px-3 py-2 text-xs text-foreground">
            {payment.latestFailureReason}
          </span>
        ) : null}
        <span className="mt-2 flex justify-end">
          <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </span>
      </Link>
    </li>
  );
}

/**
 * Renders the mobile payment card list with honest operational states.
 *
 * @param props - Component props.
 * @returns The card list, or the appropriate state presentation.
 */
export function PaymentMobileCardList({
  data,
  isPending,
  isError,
  hasActiveFilters,
  onRetry,
}: PaymentMobileCardListProps) {
  if (isPending) {
    return (
      <div className="flex flex-col gap-3" aria-label="Payments loading">
        {[0, 1].map((index) => (
          <div
            key={index}
            className="h-20 animate-pulse rounded-xl border border-border bg-muted/40"
          />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center" role="alert">
        <p className="text-sm font-medium">Payments could not be loaded</p>
        <p className="mt-1 text-sm text-muted-foreground">Check your connection and try again.</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 min-h-11 w-full rounded-lg bg-primary text-sm font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
        >
          Try again
        </button>
      </div>
    );
  }

  const payments = data?.payments ?? [];
  if (payments.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center">
        {hasActiveFilters ? (
          <SearchX aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        ) : (
          <Wallet aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        )}
        <p className="mt-2 text-sm font-medium">
          {hasActiveFilters ? 'No payments match these filters' : 'No payments yet'}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {hasActiveFilters
            ? 'Try a different search or reset the filters.'
            : 'Payment outcomes appear here when customers pay for orders.'}
        </p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {payments.map((payment) => (
        <PaymentMobileCard key={payment.id} payment={payment} />
      ))}
    </ul>
  );
}
