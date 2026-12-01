import { UserRound } from 'lucide-react';

import { cn } from '@spareparts/ui/lib/utils';

import { formatAuditTimestamp, toAuditIsoTimestamp } from '@/lib/audit';

import { CopyableId } from '../page';
import { AuditOutcomeBadge } from './audit-outcome-badge';

interface AuditAttributionProps {
  actorName?: string | null;
  actorId?: string | null;
  actorRole?: string | null;
  actorScope?: string | null;
  timestamp?: string | number | Date | null;
  intent?: string | null;
  outcome?: string | null;
  correlationId?: string | null;
  requestId?: string | null;
  className?: string;
}

export function AuditAttribution({
  actorName,
  actorId,
  actorRole,
  actorScope,
  timestamp,
  intent,
  outcome,
  correlationId,
  requestId,
  className,
}: AuditAttributionProps) {
  const actorDisplay = actorName?.trim() || actorId?.trim() || 'Actor not recorded';
  const formattedTimestamp = formatAuditTimestamp(timestamp);
  const isoTimestamp = toAuditIsoTimestamp(timestamp);

  return (
    <section
      aria-label="Audit attribution"
      className={cn(
        'rounded-xl border border-border bg-card p-3.5 text-card-foreground sm:p-4',
        className,
      )}
    >
      <div className="flex flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground"
            >
              <UserRound className="size-3.5" />
            </div>
            <div className="min-w-0">
              <p className="break-words text-xs leading-5 font-medium">{actorDisplay}</p>
              {actorName?.trim() && actorId?.trim() ? (
                <CopyableId
                  value={actorId}
                  label="actor ID"
                  className="text-muted-foreground"
                />
              ) : null}
            </div>
          </div>
          <div className="min-w-0 sm:text-right">
            <p className="text-xs leading-5 font-medium tracking-wide text-muted-foreground uppercase">
              Occurred
            </p>
            {formattedTimestamp && isoTimestamp ? (
              <time dateTime={isoTimestamp} className="text-xs leading-5 font-medium break-all">
                {formattedTimestamp}
              </time>
            ) : (
              <p className="text-xs leading-5 font-medium text-muted-foreground">
                Timestamp not recorded
              </p>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-3">
          <AuditAttributionField label="Actor role" value={actorRole} missing="Not recorded" />
          <AuditAttributionField
            label="Authority scope"
            value={actorScope}
            missing="Not recorded"
          />
          <div className="min-w-0">
            <dt className="text-xs leading-5 font-medium tracking-wide text-muted-foreground uppercase">
              Outcome
            </dt>
            <dd className="mt-1">
              <AuditOutcomeBadge outcome={outcome} />
            </dd>
          </div>
          {intent?.trim() ? (
            <AuditAttributionField
              label="Intent"
              value={intent}
              className="sm:col-span-2 lg:col-span-3"
            />
          ) : null}
          <AuditAttributionField
            label="Correlation ID"
            value={correlationId}
            missing="Not recorded"
            mono
          />
          <AuditAttributionField label="Request ID" value={requestId} missing="Not recorded" mono />
        </dl>
      </div>
    </section>
  );
}

function AuditAttributionField({
  label,
  value,
  missing = 'Not recorded',
  mono = false,
  className,
}: {
  label: string;
  value?: string | null;
  missing?: string;
  mono?: boolean;
  className?: string;
}) {
  const displayValue = value?.trim();

  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-xs leading-5 font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className={cn('mt-1 text-xs leading-5 break-all', !displayValue && 'text-muted-foreground')}>
        {displayValue ? (
          mono ? (
            <CopyableId value={displayValue} label={label} />
          ) : (
            displayValue
          )
        ) : (
          missing
        )}
      </dd>
    </div>
  );
}
