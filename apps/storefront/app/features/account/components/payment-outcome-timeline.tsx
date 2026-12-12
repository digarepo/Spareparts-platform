import type { OrderView } from '../../../lib/contracts';
import { formatMoney as formatMoneyInCurrency } from '@spareparts/ui/lib/format';
import { PaymentRecoveryPanel } from '../../checkout/components/payment-recovery-panel';

/**
 * Payment outcome timeline (STOREUI12-035).
 *
 * @remarks
 * - **Scope:** account order detail.
 * - **Authority:** coverage state comes from the server's reconstructable
 *   payment coverage projection; recovery actions come from real payment
 *   sessions. Neither implies order truth (Domain S) — a failed or missing
 *   payment never cancels the order.
 * - **Invariants:** no attempt data is fabricated and raw payment method
 *   details are never displayed.
 */
const METHOD_LABELS: Record<string, string> = {
  cash_on_delivery: 'Cash on delivery',
  bank_transfer: 'Bank transfer',
  mobile_money: 'Mobile money',
  card: 'Card',
};

/** Supported payment currencies use two minor-unit digits (contract-enforced exactness). */
function minorToDecimalString(amountMinor: number): string {
  return (amountMinor / 100).toFixed(2);
}

function CoverageLine({ order }: { order: OrderView }) {
  const coverage = order.paymentCoverage;
  if (!coverage) return null;

  if (coverage.coverageStatus === 'complete') {
    return (
      <p className="rounded-md bg-success/10 px-3 py-2 text-sm text-success">
        Paid in full ·{' '}
        {formatMoneyInCurrency(
          minorToDecimalString(coverage.amountCoveredMinor),
          coverage.currency,
        ) ?? 'Not available'}
      </p>
    );
  }
  if (coverage.coverageStatus === 'partial') {
    return (
      <p className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
        Partially paid ·{' '}
        {formatMoneyInCurrency(
          minorToDecimalString(coverage.amountCoveredMinor),
          coverage.currency,
        ) ?? 'Not available'}{' '}
        of{' '}
        {formatMoneyInCurrency(minorToDecimalString(coverage.amountDueMinor), coverage.currency) ??
          'Not available'}{' '}
        covered
      </p>
    );
  }
  return (
    <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
      No payment has been received yet. Payment problems never cancel your order.
    </p>
  );
}

export function PaymentOutcomeTimeline({ order }: { order: OrderView }) {
  const metadata = order.metadata ?? {};
  const rawMethod =
    typeof metadata['paymentMethod'] === 'string' ? metadata['paymentMethod'] : undefined;
  const method = rawMethod ? (METHOD_LABELS[rawMethod] ?? rawMethod) : undefined;
  const onlineMethod =
    rawMethod === 'mobile_money' || rawMethod === 'card' || rawMethod === 'bank_transfer'
      ? rawMethod
      : undefined;
  const fullyCovered = order.paymentCoverage?.coverageStatus === 'complete';

  return (
    <div className="flex flex-col gap-2">
      {method ? (
        <p className="text-sm text-muted-foreground">
          Payment method: <span className="font-medium text-foreground">{method}</span>
        </p>
      ) : null}
      <CoverageLine order={order} />
      {onlineMethod && !fullyCovered ? (
        <PaymentRecoveryPanel orderIds={[order.id]} method={onlineMethod} />
      ) : rawMethod === 'cash_on_delivery' ? (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          No online payment is needed now. Pay when your order is delivered.
        </p>
      ) : null}
    </div>
  );
}
