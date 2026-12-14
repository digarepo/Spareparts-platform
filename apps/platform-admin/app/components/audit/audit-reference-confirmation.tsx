import type { ReactNode } from 'react';
import { AlertTriangle, CircleCheck } from 'lucide-react';

import { cn } from '@spareparts/ui/lib/utils';

import { CopyableId } from '../page';

interface AuditReferenceConfirmationProps {
  auditReference?: string | null;
  correlationId?: string | null;
  requestId?: string | null;
  action?: ReactNode;
  className?: string;
}

export function AuditReferenceConfirmation({
  auditReference,
  correlationId,
  requestId,
  action,
  className,
}: AuditReferenceConfirmationProps) {
  const references = [
    ['Audit reference', auditReference],
    ['Correlation ID', correlationId],
    ['Request ID', requestId],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()));
  const recorded = references.length > 0;
  const Icon = recorded ? CircleCheck : AlertTriangle;

  return (
    <aside
      role="status"
      aria-live="polite"
      className={cn(
        'rounded-xl border px-3 py-2.5 shadow-xs sm:px-4',
        recorded
          ? 'border-primary/25 bg-primary/10 text-primary'
          : 'border-warning-border bg-warning text-warning-foreground',
        className,
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="text-xs leading-5 font-semibold">
              {recorded ? 'Recorded in audit log' : 'Audit reference unavailable'}
            </p>
            <p className="text-xs leading-5 opacity-90">
              {recorded
                ? 'The action outcome is linked to the audit trail reference below.'
                : 'Do not treat this action as traceable until an audit reference, correlation ID, or request ID is available.'}
            </p>
            {references.length > 0 ? (
              <dl className="space-y-1 pt-1">
                {references.map(([label, value]) => (
                  <div key={label} className="min-w-0 text-xs leading-5">
                    <dt className="inline font-medium">{label}: </dt>
                    <dd className="inline opacity-90">
                      <CopyableId value={value} label={label} />
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </div>
        </div>
        {action ? <div className="shrink-0 sm:pt-0.5">{action}</div> : null}
      </div>
    </aside>
  );
}
