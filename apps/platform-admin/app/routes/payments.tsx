/**
 * Defines the guarded `payments` admin route module.
 *
 * @remarks
 * Read-only, privacy-safe payments observability. Tier A metrics render by
 * default; the recent-events list and event drilldown require elevated
 * permissions enforced by the backend.
 */

import { useSearchParams } from 'react-router';
import { RefreshCw } from 'lucide-react';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import type { AdminPaymentMetricsWindow } from '@spareparts/contracts/admin';
import type { Route } from './+types/payments';
import {
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
  AdminButton,
  CopyableId,
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { usePlatformAuth } from '../lib/auth/platform-auth-context';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { formatDateTime, formatMoney } from '../lib/format';
import { getAdminRouteMeta } from '../lib/navigation';
import {
  PAYMENTS_EVENTS_PERMISSION,
  PAYMENTS_EVENT_DETAIL_PERMISSION,
  adminPaymentMetricsQueryOptions,
  useAdminOrderCollectionsQuery,
  useAdminPaymentEventQuery,
  useAdminPaymentEventsQuery,
  useAdminPaymentMetricsQuery,
} from '../lib/payments';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import { statusVariant } from '../lib/status';

export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('payments');
}

export const clientLoader = createAdminPrefetchLoader(() => ({
  warmup: [adminPaymentMetricsQueryOptions('7d')],
}));

const WINDOWS: { id: AdminPaymentMetricsWindow; label: string }[] = [
  { id: '24h', label: 'Last 24 hours' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
];

function errorView(error: unknown, retry: () => void) {
  const view = describeAdminError(error);
  return (
    <div role="alert">
      <p className="text-sm font-medium">{view.title}</p>
      <p className="text-xs text-muted-foreground">{view.description}</p>
      {view.correlationId ? (
        <p className="text-xs">
          Reference: <CopyableId value={view.correlationId} label="correlation ID" />
        </p>
      ) : null}
      {view.retryable ? (
        <AdminButton className="mt-3" variant="outline" onClick={retry}>
          Retry
        </AdminButton>
      ) : null}
    </div>
  );
}

export default function PaymentsRoute() {
  const { state } = usePlatformAuth();
  const [params, setParams] = useSearchParams();
  const permissions =
    state.status === 'authenticated' ? new Set(state.user.permissions) : new Set<string>();
  const canListEvents = permissions.has(PAYMENTS_EVENTS_PERMISSION);
  const canViewEvent = permissions.has(PAYMENTS_EVENT_DETAIL_PERMISSION);

  const windowParam = params.get('window');
  const window: AdminPaymentMetricsWindow =
    windowParam === '24h' || windowParam === '30d' ? windowParam : '7d';
  const selectedEventId = params.get('event');

  const metrics = useAdminPaymentMetricsQuery(window);
  const events = useAdminPaymentEventsQuery(canListEvents);
  const collections = useAdminOrderCollectionsQuery(canListEvents);
  const eventDetail = useAdminPaymentEventQuery(selectedEventId, canViewEvent);

  const degradation = evaluateAdminDataDegradation(
    metrics.isError ? metrics.error : undefined,
    Boolean(metrics.data),
  );
  const data = degradation.mode === 'hidden' ? undefined : metrics.data;
  const metricsDenied = degradation.mode === 'hidden';
  const refresh = () => {
    void metrics.refetch();
    if (canListEvents) void events.refetch();
    if (canViewEvent && selectedEventId) void eventDetail.refetch();
  };
  const selectEvent = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('event', id);
    else next.delete('event');
    setParams(next);
  };

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Payments"
        description="Payment activity across the platform. Identities and card details are never shown."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            {data ? <AdminLastRefreshed refreshedAt={metrics.dataUpdatedAt} /> : null}
          </>
        }
        actions={
          !metricsDenied ? (
            <AdminButton
              disabled={metrics.isFetching || events.isFetching}
              onClick={refresh}
              type="button"
              variant="outline"
            >
              <RefreshCw
                aria-hidden="true"
                className={metrics.isFetching ? 'animate-spin' : undefined}
              />
              {metrics.isFetching ? 'Refreshing…' : 'Refresh'}
            </AdminButton>
          ) : undefined
        }
      />
      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={metrics.dataUpdatedAt}
          onRetry={refresh}
        />
      ) : null}

      <AdminSection title="Aggregate metrics">
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Metrics window">
          {WINDOWS.map((option) => (
            <AdminButton
              key={option.id}
              variant={window === option.id ? 'secondary' : 'outline'}
              aria-pressed={window === option.id}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set('window', option.id);
                setParams(next);
              }}
            >
              {option.label}
            </AdminButton>
          ))}
        </div>
        {metrics.isPending && !data ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status">
            <span className="sr-only">Loading payment metrics</span>
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
          </div>
        ) : null}
        {metrics.isError && !data ? (
          <AdminCard title="Metrics unavailable">{errorView(metrics.error, refresh)}</AdminCard>
        ) : null}
        {data ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <AdminCard title="Payments" description="Started in this window.">
              <p className="text-2xl font-semibold tabular-nums">{data.payments.total}</p>
              {data.payments.byStatus.length > 0 ? (
                <ul className="mt-3 flex flex-wrap gap-2" aria-label="Payments by status">
                  {data.payments.byStatus.map((group) => (
                    <li key={group.status}>
                      <Badge variant={statusVariant(group.status)}>
                        {group.status}: {group.count}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
            </AdminCard>
            <AdminCard title="Succeeded volume" description="Completed payments in this window.">
              {data.succeededByCurrency.length === 0 ? (
                <p className="text-xs text-muted-foreground">No completed payments.</p>
              ) : (
                <ul className="space-y-1" aria-label="Succeeded volume by currency">
                  {data.succeededByCurrency.map((entry) => (
                    <li key={entry.currency} className="text-lg font-semibold tabular-nums">
                      {formatMoney(entry.amount, entry.currency)}
                      <span className="ml-2 text-sm font-normal text-muted-foreground">
                        {entry.count} {entry.count === 1 ? 'payment' : 'payments'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </AdminCard>
            <AdminCard
              title="Provider events"
              description="Webhook activity received in this window."
            >
              <p className="text-2xl font-semibold tabular-nums">{data.providerEvents.total}</p>
              {data.providerEvents.byProcessingStatus.length > 0 ? (
                <ul className="mt-3 flex flex-wrap gap-2" aria-label="Events by processing status">
                  {data.providerEvents.byProcessingStatus.map((group) => (
                    <li key={group.status}>
                      <Badge variant={statusVariant(group.status)}>
                        {group.status}: {group.count}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
            </AdminCard>
            {data.payments.byProvider.length > 0 ? (
              <AdminCard title="Providers" description="Payments by provider in this window.">
                <ul className="flex flex-wrap gap-2" aria-label="Payments by provider">
                  {data.payments.byProvider.map((group) => (
                    <li key={group.provider}>
                      <Badge variant="neutral">
                        {group.provider}: {group.count}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </AdminCard>
            ) : null}
          </div>
        ) : null}
      </AdminSection>

      <AdminSection title="Recent payment events">
        {!canListEvents ? (
          <AdminCard title="Restricted">
            <p className="text-xs text-muted-foreground">
              Your access covers aggregate metrics only. Event-level review requires additional
              permission.
            </p>
          </AdminCard>
        ) : events.isPending ? (
          <div className="space-y-2" role="status">
            <span className="sr-only">Loading payment events</span>
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : events.isError ? (
          <AdminCard title="Events unavailable">{errorView(events.error, refresh)}</AdminCard>
        ) : (
          <>
            {(events.data?.pages.flatMap((page) => page.events) ?? []).length === 0 ? (
              <AdminCard title="No payment events">
                <p className="text-xs text-muted-foreground">
                  No provider events have been received yet.
                </p>
              </AdminCard>
            ) : (
              <ul className="space-y-2" aria-label="Recent payment events">
                {events
                  .data!.pages.flatMap((page) => page.events)
                  .map((event) => (
                    <li key={event.id}>
                      <button
                        type="button"
                        className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-left text-xs"
                        aria-pressed={selectedEventId === event.id}
                        onClick={() => selectEvent(selectedEventId === event.id ? null : event.id)}
                      >
                        <span className="font-medium">{event.eventType}</span>
                        <Badge variant={statusVariant(event.processingStatus)}>
                          {event.processingStatus}
                        </Badge>
                        <span className="text-muted-foreground">{event.provider}</span>
                        <span className="ml-auto text-muted-foreground">
                          <ActivityTimestamp value={event.receivedAt} />
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            )}
            {events.hasNextPage ? (
              <AdminButton
                className="mt-3"
                variant="outline"
                disabled={events.isFetchingNextPage}
                onClick={() => void events.fetchNextPage()}
              >
                {events.isFetchingNextPage ? 'Loading…' : 'Load more events'}
              </AdminButton>
            ) : null}
          </>
        )}
      </AdminSection>

      <AdminSection title="Cash on delivery collections">
        {!canListEvents ? (
          <AdminCard title="Restricted">
            <p className="text-xs text-muted-foreground">
              Collection-level review requires additional permission.
            </p>
          </AdminCard>
        ) : collections.isPending ? (
          <div className="space-y-2" role="status">
            <span className="sr-only">Loading cash collections</span>
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : collections.isError ? (
          <AdminCard title="Collections unavailable">
            {errorView(collections.error, () => void collections.refetch())}
          </AdminCard>
        ) : (
          <>
            {(collections.data?.pages.flatMap((page) => page.collections) ?? []).length === 0 ? (
              <AdminCard title="No cash collections">
                <p className="text-xs text-muted-foreground">
                  No merchant cash collections have been recorded yet.
                </p>
              </AdminCard>
            ) : (
              <ul className="space-y-2" aria-label="Cash on delivery collections">
                {collections
                  .data!.pages.flatMap((page) => page.collections)
                  .map((collection) => (
                    <li
                      key={collection.id}
                      className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-xs"
                    >
                      <Badge variant={collection.status === 'recorded' ? 'success' : 'warning'}>
                        {collection.status === 'recorded' ? 'Recorded' : 'Reversed'}
                      </Badge>
                      <span className="font-semibold tabular-nums">
                        {formatMoney(collection.collectedAmount, collection.currency)}
                      </span>
                      <span className="text-muted-foreground">of</span>
                      <span className="tabular-nums text-muted-foreground">
                        {formatMoney(collection.expectedAmount, collection.currency)} expected
                      </span>
                      <span className="text-muted-foreground">
                        Order{' '}
                        <CopyableId value={collection.orderReference} label="order reference" />
                      </span>
                      {collection.receiptReference ? (
                        <span className="font-mono text-muted-foreground">
                          {collection.receiptReference}
                        </span>
                      ) : null}
                      <span className="ml-auto text-muted-foreground">
                        <ActivityTimestamp value={collection.recordedAt} />
                      </span>
                      {collection.status === 'reversed' && collection.reversalReason ? (
                        <p className="w-full text-muted-foreground">
                          Reversed: {collection.reversalReason}
                        </p>
                      ) : null}
                    </li>
                  ))}
              </ul>
            )}
            {collections.hasNextPage ? (
              <AdminButton
                className="mt-3"
                variant="outline"
                disabled={collections.isFetchingNextPage}
                onClick={() => void collections.fetchNextPage()}
              >
                {collections.isFetchingNextPage ? 'Loading…' : 'Load more collections'}
              </AdminButton>
            ) : null}
          </>
        )}
      </AdminSection>

      {selectedEventId ? (
        <AdminSection title="Event detail">
          {!canViewEvent ? (
            <AdminCard title="Restricted">
              <p className="text-xs text-muted-foreground">
                Event drilldown requires additional permission. The event reference is{' '}
                <CopyableId value={selectedEventId} label="event reference" />.
              </p>
            </AdminCard>
          ) : eventDetail.isPending ? (
            <div role="status">
              <span className="sr-only">Loading event detail</span>
              <Skeleton className="h-48" />
            </div>
          ) : eventDetail.isError ? (
            <AdminCard title="Event unavailable">{errorView(eventDetail.error, refresh)}</AdminCard>
          ) : eventDetail.data ? (
            <AdminCard
              title={`${eventDetail.data.event.eventType} (${eventDetail.data.event.provider})`}
              description="Operational detail only. Provider references are digested."
            >
              <dl className="grid gap-4 sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">Processing status</dt>
                  <dd className="mt-1">
                    <Badge variant={statusVariant(eventDetail.data.event.processingStatus)}>
                      {eventDetail.data.event.processingStatus}
                    </Badge>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Provider event digest</dt>
                  <dd className="mt-1">
                    <CopyableId
                      value={eventDetail.data.event.providerEventDigest}
                      label="provider event digest"
                    />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Occurred at</dt>
                  <dd className="mt-1 text-xs">
                    {formatDateTime(eventDetail.data.event.occurredAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Received at</dt>
                  <dd className="mt-1 text-xs">
                    {formatDateTime(eventDetail.data.event.receivedAt)}
                  </dd>
                </div>
                {eventDetail.data.event.processingError ? (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Processing error</dt>
                    <dd className="mt-1 break-words text-xs">
                      {eventDetail.data.event.processingError}
                    </dd>
                  </div>
                ) : null}
              </dl>
              {eventDetail.data.payment ? (
                <div className="mt-5 space-y-3 border-t pt-4">
                  <h3 className="text-sm font-medium">Linked payment</h3>
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <dt className="text-xs text-muted-foreground">Status</dt>
                      <dd className="mt-1">
                        <Badge variant={statusVariant(eventDetail.data.payment.status)}>
                          {eventDetail.data.payment.status}
                        </Badge>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Amount</dt>
                      <dd className="mt-1 text-xs font-semibold tabular-nums">
                        {formatMoney(
                          eventDetail.data.payment.amount,
                          eventDetail.data.payment.currency,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Payment reference</dt>
                      <dd className="mt-1">
                        <CopyableId
                          value={eventDetail.data.payment.reference}
                          label="payment reference"
                        />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Order reference</dt>
                      <dd className="mt-1">
                        <CopyableId
                          value={eventDetail.data.payment.orderReference}
                          label="order reference"
                        />
                      </dd>
                    </div>
                  </dl>
                  {eventDetail.data.payment.attempts.length > 0 ? (
                    <ul className="space-y-2" aria-label="Payment attempts">
                      {eventDetail.data.payment.attempts.map((attempt) => (
                        <li
                          key={attempt.reference}
                          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
                        >
                          <Badge variant={statusVariant(attempt.status)}>{attempt.status}</Badge>
                          <CopyableId value={attempt.reference} label="attempt reference" />
                          {attempt.failureReason ? (
                            <span className="text-muted-foreground">{attempt.failureReason}</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : (
                <p className="mt-4 border-t pt-4 text-xs text-muted-foreground">
                  This event is not linked to a payment.
                </p>
              )}
            </AdminCard>
          ) : null}
        </AdminSection>
      ) : null}
    </AdminPage>
  );
}
