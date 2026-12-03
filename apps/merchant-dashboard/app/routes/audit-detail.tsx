/** Tenant audit detail route: read-only single-event evidence view. */

import { useParams } from 'react-router';
import { Badge } from '@spareparts/ui';

import { CopyableId, DetailItem, MerchantLastRefreshed, MerchantPage, MerchantPageHeader, MerchantSection } from '../components/page';
import { formatDateTime } from '../lib/format';
import { useMerchantAuditEventQuery } from '../lib/audit';
import { getMerchantRouteMeta } from '../lib/navigation';
import { formatStatusLabel } from '../lib/status';

export function meta() { return getMerchantRouteMeta('audit-detail'); }

function DetailValue({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <>Not recorded</>;
  if (typeof value === 'string') return <>{value}</>;
  return <span className="font-mono text-xs break-all">{JSON.stringify(value)}</span>;
}

export default function AuditDetailRoute() {
  const { eventRef = '' } = useParams();
  const query = useMerchantAuditEventQuery(decodeURIComponent(eventRef));
  const event = query.data;

  return <MerchantPage>
    <MerchantPageHeader
      title="Audit detail"
      description="Read-only audit evidence for one recorded action. Audit rows are immutable."
      metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
    />
    {query.isPending && !event ? (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground" role="status">Loading audit detail.</div>
    ) : null}
    {query.isError ? <p role="alert">Audit detail is unavailable. Unverified information is not shown.</p> : null}
    {event ? <>
      <MerchantSection title="Event summary">
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <DetailItem label="Event reference" value={<CopyableId value={event.ref} label="Event reference" />} />
          <DetailItem label="Domain" value={<Badge variant="neutral">{formatStatusLabel(event.source)}</Badge>} />
          <DetailItem label="Action" value={<span className="font-mono text-xs">{event.action}</span>} />
          <DetailItem label="Outcome" value={
            <Badge variant={event.outcome === 'success' ? 'success' : 'destructive'}>{formatStatusLabel(event.outcome)}</Badge>
          } />
          <DetailItem label="Actor" value={event.actorAccountId ? <CopyableId value={event.actorAccountId} label="Actor account ID" /> : 'System'} />
          <DetailItem label="Actor type" value={formatStatusLabel(event.actorType)} />
          <DetailItem label="Time" value={formatDateTime(event.createdAt)} />
          <DetailItem label="Correlation ID" value={event.correlationId ? <CopyableId value={event.correlationId} label="correlation ID" /> : 'Not recorded'} />
          <DetailItem label="Target type" value={formatStatusLabel(event.entityType)} />
          <DetailItem label="Target" value={event.entityId ? <CopyableId value={event.entityId} label={`${event.entityType} ID`} /> : 'Not recorded'} />
          <DetailItem label="Intent" value={event.intent ?? 'Not recorded'} />
          <DetailItem label="Reason" value={event.reason ?? 'Not recorded'} />
          {event.failureReason ? <DetailItem label="Failure reason" value={event.failureReason} /> : null}
        </dl>
      </MerchantSection>
      <MerchantSection title="Event detail">
        <dl className="grid gap-3 sm:grid-cols-2">
          {Object.entries(event.detail).map(([key, value]) => (
            <DetailItem key={key} label={formatStatusLabel(key)} value={<DetailValue value={value} />} />
          ))}
        </dl>
      </MerchantSection>
    </> : null}
  </MerchantPage>;
}
