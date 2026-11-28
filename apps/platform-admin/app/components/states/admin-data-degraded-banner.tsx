import { Button } from '@spareparts/ui/components/ui/button';

import { degradedBannerDescription, type AdminDataDegradation } from '@/lib/errors/degraded-data';
import { DegradedDataBanner } from './degraded-data-banner';

interface AdminDataDegradedBannerProps {
  degradation: AdminDataDegradation;
  dataUpdatedAt?: number;
  onRetry?: () => void;
  className?: string;
}

function formatUpdatedAt(timestamp: number): { iso: string; label: string } {
  const date = new Date(timestamp);
  return {
    iso: date.toISOString(),
    label: new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date),
  };
}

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
            className="min-h-11 w-full px-4 whitespace-normal sm:w-auto"
          >
            Retry
          </Button>
        ) : undefined
      }
      className={className}
    />
  );
}
