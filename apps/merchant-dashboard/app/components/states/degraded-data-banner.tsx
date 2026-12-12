/**
 * Provides the shared presentation primitive for partial, stale, and unavailable data states.
 *
 * @remarks
 * - **Scope:** merchant-dashboard presentation.
 * - **Authority:** caller-supplied safe copy, timestamps, references, and recovery actions.
 * - **Invariants:** degradation is explicit, meaning is textual as well as visual, and silent fallback is impossible.
 */

import type { ReactNode } from 'react';
import { AlertTriangle, Clock3, CloudOff, type LucideIcon } from 'lucide-react';

import { cn } from '@spareparts/ui/lib/utils';
import { CopyableId } from '../page';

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

/**
 * Renders an explicit degraded-data banner.
 *
 * @param props - Component props.
 * @param props.kind - Whether data is partial, stale, or unavailable.
 * @param props.title - Optional safe title overriding the default kind-specific title.
 * @param props.description - Safe explanation of the degradation.
 * @param props.correlationId - Optional safe support reference.
 * @param props.staleAt - Optional machine-readable timestamp for the last successful refresh.
 * @param props.staleLabel - Optional visible timestamp label.
 * @param props.action - Optional recovery action.
 * @param props.live - Accessibility live-region urgency.
 * @param props.className - Optional additional banner classes.
 * @returns The degraded-data aside element.
 */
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
        'rounded-xl border border-warning-border bg-warning px-3 py-2.5 text-warning-foreground shadow-xs sm:px-4',
        className,
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="text-xs leading-5 font-semibold">{title ?? copy.title}</p>
            <p className="text-xs leading-5 text-warning-foreground/90">{description}</p>
            {staleAt || staleLabel ? (
              <p className="text-xs leading-5 text-warning-foreground/80">
                Last updated:{' '}
                {staleAt ? <time dateTime={staleAt}>{staleLabel ?? staleAt}</time> : staleLabel}
              </p>
            ) : null}
            {correlationId ? (
              <p className="text-xs leading-5 text-warning-foreground/80">
                Reference: <CopyableId value={correlationId} label="correlation ID" />
              </p>
            ) : null}
          </div>
        </div>
        {action ? <div className="shrink-0 sm:pt-0.5">{action}</div> : null}
      </div>
    </aside>
  );
}
