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
                value={<span className="font-mono text-xs">{event.action}</span>}
              />
              <DetailItem
                label="Outcome"
                value={
                  <Badge variant={event.outcome === 'success' ? 'success' : 'destructive'}>
                    {formatStatusLabel(event.outcome)}
                  </Badge>
                }
              />
              <DetailItem
                label="Domain"
                value={<Badge variant="neutral">{formatStatusLabel(event.source)}</Badge>}
              />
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
                value={
                  event.actorAccountId ? (
                    <CopyableId value={event.actorAccountId} label="Actor account ID" />
                  ) : (
                    'System'
                  )
                }
              />
              <DetailItem label="Actor type" value={formatStatusLabel(event.actorType)} />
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
            {Object.keys(event.detail).length === 0 ? (
              <p className="text-xs text-muted-foreground">No additional detail recorded.</p>
            ) : (
              <dl className="grid gap-3 sm:grid-cols-2">
                {Object.entries(event.detail).map(([key, value]) => (
                  <DetailItem
                    key={key}
                    label={humanizeKey(key)}
                    value={<DetailValue value={value} />}
                  />
                ))}
              </dl>
            )}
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
