import type { OrderView } from '../../../lib/contracts';
import { PaymentRecoveryPanel } from '../../checkout/components/payment-recovery-panel';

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
  const rawMethod =
    typeof metadata['paymentMethod'] === 'string' ? metadata['paymentMethod'] : undefined;
  const method = rawMethod ? (METHOD_LABELS[rawMethod] ?? rawMethod) : undefined;
  const onlineMethod =
    rawMethod === 'mobile_money' || rawMethod === 'card' || rawMethod === 'bank_transfer'
      ? rawMethod
      : undefined;

  return (
    <div className="flex flex-col gap-2">
      {method ? (
        <p className="text-sm text-muted-foreground">
          Payment method: <span className="font-medium text-foreground">{method}</span>
        </p>
      ) : null}
      {onlineMethod ? (
        <PaymentRecoveryPanel orderIds={[order.id]} method={onlineMethod} />
      ) : rawMethod === 'cash_on_delivery' ? (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          No online payment is needed now. Pay when your order is delivered.
        </p>
      ) : null}
    </div>
  );
}
