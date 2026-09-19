import type { OrderView } from '../../../lib/contracts';

/**
 * Payment outcome timeline (STOREUI12-035).
 *
 * @remarks
 * - **Scope:** account order detail.
 * - **Invariants:** payment attempts are downstream of the order — a failed
 *   attempt never implies cancellation, and no attempt data is fabricated.
 *   Raw payment method details are never displayed.
 */
const METHOD_LABELS: Record<string, string> = {
  cash_on_delivery: 'Cash on delivery',
  bank_transfer: 'Bank transfer',
  mobile_money: 'Mobile money',
  card: 'Card',
};

export function PaymentOutcomeTimeline({ order }: { order: OrderView }) {
  const metadata = order.metadata ?? {};
  const method =
    typeof metadata['paymentMethod'] === 'string'
      ? METHOD_LABELS[metadata['paymentMethod']] ?? metadata['paymentMethod']
      : undefined;

  return (
    <div className="flex flex-col gap-2">
      {method ? (
        <p className="text-sm text-muted-foreground">
          Payment method:{' '}
          <span className="font-medium text-foreground">{method}</span>
        </p>
      ) : null}
      <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
        No payment attempts recorded yet. Payment outcomes appear here as
        they happen — a failed attempt does not cancel the order.
      </p>
    </div>
  );
}
