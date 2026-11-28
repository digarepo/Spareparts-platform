import type { ReactNode } from 'react';
import { AlertTriangle, Clock3, CloudOff, type LucideIcon } from 'lucide-react';

import { cn } from '@spareparts/ui/lib/utils';

export type DegradedDataKind = 'partial' | 'stale' | 'unavailable';

interface DegradedDataBannerProps {
  kind?: DegradedDataKind;
  title?: string;
  description: string;
  correlationId?: string;
  staleAt?: string;
  staleLabel?: string;
  action?: ReactNode;
  live?: 'polite' | 'assertive';
  className?: string;
}

const copyByKind: Record<DegradedDataKind, { title: string; icon: LucideIcon }> = {
  partial: {
    title: 'Some data is unavailable',
    icon: AlertTriangle,
  },
  stale: {
    title: 'Showing stale data',
    icon: Clock3,
  },
  unavailable: {
    title: 'Current data unavailable',
    icon: CloudOff,
  },
};

export function DegradedDataBanner({
  kind = 'partial',
  title,
  description,
  correlationId,
  staleAt,
  staleLabel,
  action,
  live = 'polite',
  className,
}: DegradedDataBannerProps) {
  const copy = copyByKind[kind];
  const Icon = copy.icon;

  return (
    <aside
      role={live === 'assertive' ? 'alert' : 'status'}
      aria-live={live}
      className={cn(
        'rounded-xl border border-warning-border bg-warning px-4 py-3 text-warning-foreground shadow-xs sm:px-5',
        className,
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm leading-6 font-semibold">{title ?? copy.title}</p>
            <p className="text-sm leading-6 text-warning-foreground/90">{description}</p>
            {staleAt || staleLabel ? (
              <p className="text-sm leading-6 text-warning-foreground/80">
                Last updated:{' '}
                {staleAt ? <time dateTime={staleAt}>{staleLabel ?? staleAt}</time> : staleLabel}
              </p>
            ) : null}
            {correlationId ? (
              <p className="font-mono text-sm leading-6 break-all text-warning-foreground/80">
                Reference: {correlationId}
              </p>
            ) : null}
          </div>
        </div>
        {action ? <div className="shrink-0 sm:pt-0.5">{action}</div> : null}
      </div>
    </aside>
  );
}
