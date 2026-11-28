import { UserRound } from 'lucide-react';

import { cn } from '@spareparts/ui/lib/utils';

import { formatAuditTimestamp, toAuditIsoTimestamp } from '@/lib/audit';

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
        'rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5',
        className,
      )}
    >
      <div className="flex flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground"
            >
              <UserRound className="size-5" />
            </div>
            <div className="min-w-0">
              <p className="break-words text-sm leading-6 font-semibold sm:text-base">
                {actorDisplay}
              </p>
              {actorName?.trim() && actorId?.trim() ? (
                <p className="font-mono text-xs leading-5 break-all text-muted-foreground">
                  {actorId}
                </p>
              ) : null}
            </div>
          </div>
          <div className="min-w-0 sm:text-right">
            <p className="text-xs leading-5 font-medium tracking-wide text-muted-foreground uppercase">
              Occurred
            </p>
            {formattedTimestamp && isoTimestamp ? (
              <time dateTime={isoTimestamp} className="text-sm leading-6 font-medium break-all">
                {formattedTimestamp}
              </time>
            ) : (
              <p className="text-sm leading-6 font-medium text-muted-foreground">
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
      <dd
        className={cn(
          'mt-1 text-sm leading-6 break-all',
          mono && 'font-mono',
          !displayValue && 'text-muted-foreground',
        )}
      >
        {displayValue || missing}
      </dd>
    </div>
  );
}
