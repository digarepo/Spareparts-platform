import type { OrderView } from '../../../lib/contracts';
import { formatDate } from '../../../lib/format';

/**
 * Order status timeline (STOREUI12-035).
 *
 * @remarks
 * - **Scope:** account order detail.
 * - **Invariants:** events come only from order timestamps — nothing is
 *   inferred from payment attempts; a missing step is shown as pending,
 *   never fabricated.
 */
export function OrderTimeline({ order }: { order: OrderView }) {
  const t = order.timestamps;
  const cancelled = Boolean(t.cancelledAt);

  const steps: { label: string; at?: string; state: 'done' | 'pending' | 'cancelled' }[] = cancelled
    ? [
        { label: 'Order placed', at: t.createdAt, state: 'done' },
        { label: 'Cancelled', at: t.cancelledAt, state: 'cancelled' },
      ]
    : [
        { label: 'Order placed', at: t.createdAt, state: 'done' },
        { label: 'Confirmed', at: t.confirmedAt, state: t.confirmedAt ? 'done' : 'pending' },
        { label: 'Shipped', at: t.shippedAt, state: t.shippedAt ? 'done' : 'pending' },
        { label: 'Completed', at: t.completedAt, state: t.completedAt ? 'done' : 'pending' },
      ];

  return (
    <ol aria-label="Order timeline" className="flex flex-col gap-0">
      {steps.map((step, i) => (
        <li key={step.label} className="flex gap-3">
          <div className="flex flex-col items-center">
            <span
              className={`mt-0.5 inline-block size-2.5 rounded-full ${
                step.state === 'done'
                  ? 'bg-success'
                  : step.state === 'cancelled'
                    ? 'bg-destructive'
                    : 'bg-border'
              }`}
              aria-hidden
            />
            {i < steps.length - 1 && (
              <span className="w-px flex-1 bg-border" aria-hidden />
            )}
          </div>
          <div className="pb-4">
            <p className="text-sm font-medium text-foreground">{step.label}</p>
            <p className="text-xs text-muted-foreground">
              {step.at ? formatDate(step.at) : 'Pending'}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
