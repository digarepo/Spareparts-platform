/** Tenant audit detail route: structured read-only evidence view with locked PDF export. */

import { useState } from 'react';
import { useParams } from 'react-router';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { FileDown } from 'lucide-react';

import {
  CopyableId,
  DetailItem,
  MerchantButton,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import { formatDateTime } from '../lib/format';
import { downloadAuditEventPdf, useMerchantAuditEventQuery } from '../lib/audit';
import { getMerchantRouteMeta } from '../lib/navigation';
import { AppErrorState } from '../components/states/app-error-state';
import { DegradedDataBanner } from '../components/states/degraded-data-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { formatStatusLabel } from '../lib/status';
import { diffStateChanges, humanizeAuditAction, humanizeAuditSource } from '../lib/audit/humanize';

export function meta() {
  return getMerchantRouteMeta('audit-detail');
}

function DetailValue({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <>Not recorded</>;
  if (typeof value === 'string') return <>{value}</>;
  if (typeof value === 'number' || typeof value === 'boolean') return <>{String(value)}</>;
  return (
    <span className="font-mono text-xs break-all whitespace-pre-wrap">
      {JSON.stringify(value, null, 2)}
    </span>
  );
}

function humanizeKey(key: string) {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}


function asStateObject(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

/**
 * Readable field-level change evidence.
 *
 * @remarks Inventory rows carry before/after state snapshots, rendered as
 * human field changes. Order transitions carry previous and new statuses.
 * The raw recorded payload stays available under a disclosure for
 * authorized investigation; nothing is hidden that the export contains.
 */
function AuditChangeEvidence({ event }: { event: import('@spareparts/contracts/tenant').TenantAuditDetail }) {
  const detail = event.detail as Record<string, unknown>;
  const before = asStateObject(detail['beforeState']);
  const after = asStateObject(detail['afterState']);
  const changes = diffStateChanges(before, after);

  const previousStatus = typeof detail['previousStatus'] === 'string' ? detail['previousStatus'] : null;
  const newStatus = typeof detail['newStatus'] === 'string' ? detail['newStatus'] : null;
  const targetStatus = typeof detail['targetStatus'] === 'string' ? detail['targetStatus'] : null;

  const detailKeys = Object.keys(detail).filter(
    (key) => !['beforeState', 'afterState', 'previousStatus', 'newStatus'].includes(key),
  );

  return (
    <div className="space-y-4">
      {changes.length > 0 ? (
        <ul className="space-y-1.5">
          {changes.map((change) => (
            <li
              key={change.label}
              className="flex flex-wrap items-baseline gap-x-2 rounded-lg border border-border px-3 py-2 text-sm"
            >
              <span className="font-medium">{change.label}</span>
              <span className="tabular-nums text-muted-foreground">
                {change.before}
                <span aria-hidden="true"> → </span>
                <span className="text-foreground">{change.after}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {previousStatus || newStatus ? (
        <p className="rounded-lg border border-border px-3 py-2 text-sm">
          <span className="font-medium">Order status</span>{' '}
          <span className="text-muted-foreground">
            {previousStatus ? formatStatusLabel(previousStatus) : 'Not recorded'}
            <span aria-hidden="true"> → </span>
            <span className="text-foreground">
              {newStatus ? formatStatusLabel(newStatus) : (targetStatus ? formatStatusLabel(targetStatus) : 'Not recorded')}
            </span>
          </span>
        </p>
      ) : null}
      {changes.length === 0 && !previousStatus && !newStatus && detailKeys.length === 0 ? (
        <p className="text-xs text-muted-foreground">No additional detail recorded.</p>
      ) : null}
      {Object.keys(detail).length > 0 ? (
        <details className="rounded-lg border border-border px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring">
            Raw recorded evidence
          </summary>
          <dl className="mt-3 grid gap-3">
            {Object.entries(detail).map(([key, value]) => (
              <DetailItem key={key} label={humanizeKey(key)} value={<DetailValue value={value} />} />
            ))}
          </dl>
        </details>
      ) : null}
    </div>
  );
}

export default function AuditDetailRoute() {
  const { eventRef = '' } = useParams();
  const decodedRef = decodeURIComponent(eventRef);
  const query = useMerchantAuditEventQuery(decodedRef);
  const detailDegradation = evaluateAdminDataDegradation(query.error, Boolean(query.data));
  const event = query.data;
  const [exportState, setExportState] = useState<'idle' | 'pending' | 'failed'>('idle');

  const exportPdf = async () => {
    if (exportState === 'pending') return;
    setExportState('pending');
    try {
      await downloadAuditEventPdf(decodedRef);
      setExportState('idle');
    } catch {
      setExportState('failed');
    }
  };

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Audit detail"
        description="Read-only evidence for one recorded action. Audit rows are immutable; the export is a locked PDF rendering of the same evidence."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
        actions={
          event ? (
            <MerchantButton
              type="button"
              onClick={() => void exportPdf()}
              disabled={exportState === 'pending'}
            >
              <FileDown className="size-4" aria-hidden="true" />
              {exportState === 'pending' ? 'Preparing PDF' : 'Export locked PDF'}
            </MerchantButton>
          ) : undefined
        }
      />
      {query.isPending && !event ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading audit detail.
        </div>
      ) : null}
      {query.isError && detailDegradation.mode !== 'stale' ? (
        <AppErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          title="Audit detail is unavailable"
          description="Unverified information is not shown."
        />
      ) : null}
      {detailDegradation.mode === 'stale' ? (
        <DegradedDataBanner
          kind="stale"
          description="The latest refresh failed. The information below was verified earlier and remains visible only with this warning."
          correlationId={detailDegradation.view.correlationId}
          staleAt={query.dataUpdatedAt ? new Date(query.dataUpdatedAt).toISOString() : undefined}
          staleLabel={query.dataUpdatedAt ? formatDateTime(query.dataUpdatedAt) : undefined}
          action={
            <MerchantButton type="button" onClick={() => void query.refetch()}>
              Try again
            </MerchantButton>
          }
        />
      ) : null}
      {exportState === 'failed' ? (
        <p role="alert" className="text-xs text-destructive">
          The PDF export failed. The evidence on this page remains authoritative.
        </p>
      ) : null}
      {event && detailDegradation.mode !== 'hidden' ? (
        <>
          <MerchantSection title="What happened" description="The recorded action and its outcome.">
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DetailItem
                label="Action"
                value={humanizeAuditAction(event.source, event.action)}
              />
              <DetailItem
                label="Outcome"
                value={
                  <Badge variant={event.outcome === 'success' ? 'success' : 'destructive'}>
                    {formatStatusLabel(event.outcome)}
                  </Badge>
                }
              />
              <DetailItem label="Domain" value={humanizeAuditSource(event.source)} />
              <DetailItem label="Time" value={formatDateTime(event.createdAt)} />
            </dl>
          </MerchantSection>

          <MerchantSection
            title="Actor and authority"
            description="Who performed the action and under which authority."
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailItem
                label="Actor"
                value={event.actorDisplay ?? 'Staff account no longer available'}
              />
              {event.actorAccountId ? (
                <DetailItem
                  label="Actor account"
                  value={<CopyableId value={event.actorAccountId} label="Actor account ID" />}
                />
              ) : null}
            </dl>
          </MerchantSection>

          <MerchantSection title="Target entity" description="The record the action applied to.">
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailItem label="Target type" value={formatStatusLabel(event.entityType)} />
              <DetailItem
                label="Target"
                value={
                  event.entityId ? (
                    <CopyableId value={event.entityId} label={`${event.entityType} ID`} />
                  ) : (
                    'Not recorded'
                  )
                }
              />
            </dl>
          </MerchantSection>

          <MerchantSection
            title="Intent and reasoning"
            description="The declared intent, outcome reasoning, and any failure detail."
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailItem label="Intent" value={event.intent ?? 'Not recorded'} />
              <DetailItem label="Reason" value={event.reason ?? 'Not recorded'} />
              {event.failureReason ? (
                <DetailItem label="Failure reason" value={event.failureReason} />
              ) : null}
            </dl>
          </MerchantSection>

          <MerchantSection
            title="Recorded change evidence"
            description="Source-specific before and after evidence captured at write time."
          >
            <AuditChangeEvidence event={event} />
          </MerchantSection>

          <MerchantSection
            title="Traceability"
            description="References used to correlate and verify this evidence."
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailItem
                label="Event reference"
                value={<CopyableId value={event.ref} label="Event reference" />}
              />
              <DetailItem
                label="Correlation ID"
                value={
                  event.correlationId ? (
                    <CopyableId value={event.correlationId} label="correlation ID" />
                  ) : (
                    'Not recorded'
                  )
                }
              />
            </dl>
          </MerchantSection>
        </>
      ) : null}
    </MerchantPage>
  );
}
