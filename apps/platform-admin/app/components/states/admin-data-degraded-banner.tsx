/**
 * Connects normalized administrative data degradation to the shared banner presentation.
 *
 * @remarks
 * - **Scope:** platform-admin degraded-data presentation.
 * - **Authority:** caller-supplied degradation state and verified query timestamps.
 * - **Invariants:** hidden or absent degradation renders nothing; stale timestamps are never fabricated.
 */

import { Button } from '@spareparts/ui/components/ui/button';

import { formatAuditTimestamp, toAuditIsoTimestamp } from '@/lib/audit';
import { degradedBannerDescription, type AdminDataDegradation } from '@/lib/errors/degraded-data';
import { DegradedDataBanner } from './degraded-data-banner';

interface AdminDataDegradedBannerProps {
  degradation: AdminDataDegradation;
  dataUpdatedAt?: number;
  onRetry?: () => void;
  className?: string;
}

function formatUpdatedAt(timestamp: number): { iso: string; label: string } | undefined {
  const iso = toAuditIsoTimestamp(timestamp);
  const label = formatAuditTimestamp(timestamp);
  return iso && label ? { iso, label } : undefined;
}

/**
 * Renders the standard query-facing degraded-data banner for administrative pages.
 *
 * @param props - Component props.
 * @param props.degradation - Normalized degradation decision for the data set.
 * @param props.dataUpdatedAt - Optional TanStack Query timestamp for the last successful refresh.
 * @param props.onRetry - Optional retry handler for retryable degradation.
 * @param props.className - Optional additional banner classes.
 * @returns A stale/unavailable banner, or `null` when no banner should be shown.
 */
export function AdminDataDegradedBanner({
  degradation,
  dataUpdatedAt,
  onRetry,
  className,
}: AdminDataDegradedBannerProps) {
  if (degradation.mode !== 'stale' && degradation.mode !== 'unavailable') return null;

  const updated = dataUpdatedAt ? formatUpdatedAt(dataUpdatedAt) : undefined;

  return (
    <DegradedDataBanner
      kind={degradation.mode}
      description={degradedBannerDescription(degradation)}
      correlationId={degradation.view.correlationId}
      staleAt={degradation.mode === 'stale' ? updated?.iso : undefined}
      staleLabel={degradation.mode === 'stale' ? updated?.label : undefined}
      action={
        degradation.view.retryable && onRetry ? (
          <Button
            type="button"
            variant="outline"
            onClick={onRetry}
            className="min-h-11 sm:min-h-7 w-full px-4 whitespace-normal sm:w-auto"
          >
            Retry
          </Button>
        ) : undefined
      }
      className={className}
    />
  );
}
