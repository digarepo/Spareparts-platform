/** Tenant audit log route: read-only visibility into tenant-scoped audit evidence. */

import { useNavigate, useSearchParams } from 'react-router';
import type { PaginationState } from '@tanstack/react-table';
import type { Route } from './+types/audit';

import { MerchantAuditListTable } from '../components/audit';
import { AuditMobileCardList } from '../components/audit/audit-mobile-card-list';
import { MerchantFilterBar } from '../components/filter-bar';
import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import {
  defaultMerchantAuditPageSize,
  merchantAuditQueryOptions,
  parseMerchantAuditSearchParams,
  useMerchantAuditQuery,
} from '../lib/audit';
import { getMerchantRouteMeta } from '../lib/navigation';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';

const sourceOptions = [
  ['catalog', 'Catalog'],
  ['order', 'Orders'],
  ['inventory', 'Inventory'],
  ['settings', 'Settings'],
] as const;

const outcomeOptions = [
  ['success', 'Success'],
  ['failure', 'Failure'],
] as const;

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('audit');
}

export const clientLoader = createMerchantPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  const state = parseMerchantAuditSearchParams(searchParams);
  return {
    warmup: [
      merchantAuditQueryOptions({
        page: state.pageIndex + 1,
        pageSize: state.pageSize,
        source: state.source,
        outcome: state.outcome,
        actor: state.actor,
        correlationId: state.correlationId,
        createdFrom: state.createdFrom,
        createdTo: state.createdTo,
      }),
    ],
  };
});

export default function AuditRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const listState = parseMerchantAuditSearchParams(searchParams);
  const query = useMerchantAuditQuery({
    page: listState.pageIndex + 1,
    pageSize: listState.pageSize,
    source: listState.source,
    outcome: listState.outcome,
    actor: listState.actor,
    correlationId: listState.correlationId,
    createdFrom: listState.createdFrom,
    createdTo: listState.createdTo,
  });

  function updatePagination(pagination: PaginationState) {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');
    if (pagination.pageSize !== defaultMerchantAuditPageSize)
      next.set('page_size', String(pagination.pageSize));
    else next.delete('page_size');
    setSearchParams(next);
  }

  const hasActiveFilters = Boolean(
    listState.source ??
    listState.outcome ??
    listState.actor ??
    listState.correlationId ??
    listState.createdFrom ??
    listState.createdTo,
  );

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Audit log"
        description="Read-only record of auditable actions in your store. Audit evidence is append-only and cannot be edited or deleted."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      <MerchantSection title="Audit events">
        <div className="space-y-3">
          <MerchantFilterBar
            filters={[
              {
                type: 'select',
                key: 'source',
                label: 'Domain',
                allLabel: 'All domains',
                options: sourceOptions.map(([value, label]) => ({ value, label })),
              },
              {
                type: 'select',
                key: 'outcome',
                label: 'Outcome',
                allLabel: 'All outcomes',
                options: outcomeOptions.map(([value, label]) => ({ value, label })),
              },
              {
                type: 'date-range',
                key: 'created',
                label: 'Time range',
                fromKey: 'created_from',
                toKey: 'created_to',
              },
            ]}
            search={{
              key: 'correlation_id',
              label: 'Correlation ID',
              placeholder: 'Filter by correlation ID',
            }}
          />
          <div className="sm:hidden">
            <AuditMobileCardList
              data={query.data}
              hasActiveFilters={hasActiveFilters}
              isError={query.isError}
              isPending={query.isPending}
              onRetry={() => void query.refetch()}
            />
            {query.data && query.data.pagination.totalPages > 1 ? (
              <nav aria-label="Activity pages" className="mt-3 flex items-center justify-between">
                <button
                  type="button"
                  disabled={listState.pageIndex === 0}
                  onClick={() =>
                    updatePagination({
                      pageIndex: listState.pageIndex - 1,
                      pageSize: listState.pageSize,
                    })
                  }
                  className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 disabled:opacity-50"
                >
                  Previous
                </button>
                <span className="text-sm text-muted-foreground">
                  {`Page ${listState.pageIndex + 1} of ${query.data.pagination.totalPages}`}
                </span>
                <button
                  type="button"
                  disabled={listState.pageIndex + 1 >= query.data.pagination.totalPages}
                  onClick={() =>
                    updatePagination({
                      pageIndex: listState.pageIndex + 1,
                      pageSize: listState.pageSize,
                    })
                  }
                  className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 disabled:opacity-50"
                >
                  Next
                </button>
              </nav>
            ) : null}
          </div>
          <div className="hidden sm:block">
            <MerchantAuditListTable
              data={query.data}
              dataUpdatedAt={query.dataUpdatedAt}
              error={query.error}
              hasActiveFilters={hasActiveFilters}
              isError={query.isError}
              isPending={query.isPending}
              onOpenEvent={(event) => void navigate(`/audit/${encodeURIComponent(event.ref)}`)}
              onPaginationChange={updatePagination}
              onRetry={() => void query.refetch()}
              pageIndex={listState.pageIndex}
              pageSize={listState.pageSize}
            />
          </div>
        </div>
      </MerchantSection>
    </MerchantPage>
  );
}
