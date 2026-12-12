import { CheckCircle2, Circle, PackageCheck, Truck, XCircle } from 'lucide-react';

import type { OrderView } from '../../../lib/contracts';
import { formatDateTime } from '../../../lib/format';

type StepState = 'done' | 'pending' | 'cancelled';

function StepIcon({ label, state }: { label: string; state: StepState }) {
  if (state === 'cancelled') return <XCircle className="size-4 text-destructive" aria-hidden />;
  if (state === 'pending') return <Circle className="size-4 text-muted-foreground" aria-hidden />;
  if (label === 'Shipped') return <Truck className="size-4 text-info" aria-hidden />;
  if (label === 'Completed') return <CheckCircle2 className="size-4 text-success" aria-hidden />;
  return <PackageCheck className="size-4 text-success" aria-hidden />;
}

/** Customer-facing order progression derived only from authoritative order timestamps. */
export function OrderTimeline({ order }: { order: OrderView }) {
  const timestamps = order.timestamps;
  const cancelled = Boolean(timestamps.cancelledAt);

  const steps: { label: string; at?: string; state: StepState; pendingCopy: string }[] = cancelled
    ? [
        {
          label: 'Order placed',
          at: timestamps.createdAt,
          state: 'done',
          pendingCopy: 'Not yet',
        },
        {
          label: 'Cancelled',
          at: timestamps.cancelledAt,
          state: 'cancelled',
          pendingCopy: 'Not cancelled',
        },
      ]
    : [
        {
          label: 'Order placed',
          at: timestamps.createdAt,
          state: 'done',
          pendingCopy: 'Not yet',
        },
        {
          label: 'Confirmed',
          at: timestamps.confirmedAt,
          state: timestamps.confirmedAt ? 'done' : 'pending',
          pendingCopy: 'Waiting for seller confirmation',
        },
        {
          label: 'Shipped',
          at: timestamps.shippedAt,
          state: timestamps.shippedAt ? 'done' : 'pending',
          pendingCopy: 'Not shipped yet',
        },
        {
          label: 'Completed',
          at: timestamps.completedAt,
          state: timestamps.completedAt ? 'done' : 'pending',
          pendingCopy: 'Not completed yet',
        },
      ];

  return (
    <ol aria-label="Order timeline" className="flex flex-col">
      {steps.map((step, index) => (
        <li key={step.label} className="flex gap-3">
          <div className="flex flex-col items-center">
            <span
              className={`flex size-8 items-center justify-center rounded-full border ${
                step.state === 'done'
                  ? 'border-success/30 bg-success/10'
                  : step.state === 'cancelled'
                    ? 'border-destructive/30 bg-destructive/10'
                    : 'border-border bg-muted'
              }`}
            >
              <StepIcon label={step.label} state={step.state} />
            </span>
            {index < steps.length - 1 && (
              <span className="min-h-5 w-px flex-1 bg-border" aria-hidden />
            )}
          </div>
          <div className="min-w-0 pb-4 pt-1">
            <p className="text-sm font-medium text-foreground">{step.label}</p>
            {step.at ? (
              <time dateTime={step.at} className="mt-0.5 block text-xs text-muted-foreground">
                {formatDateTime(step.at)}
              </time>
            ) : (
              <p className="mt-0.5 text-xs text-muted-foreground">{step.pendingCopy}</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
