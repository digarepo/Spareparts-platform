/**
 * Defines the guarded `policies` admin route module.
 *
 * @remarks
 * The leaf feature reads the effective, deployment-managed operational policy catalog.
 * Access is enforced by the parent guarded layout before this module renders.
 */

import { useSearchParams } from 'react-router';
import { RefreshCw } from 'lucide-react';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import type { Route } from './+types/policies';
import {
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
  AdminButton,
  CopyableId,
} from '../components/page';
import { PolicyHistory } from '../components/policy-history';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { getAdminRouteMeta } from '../lib/navigation';
import { adminPoliciesQueryOptions, useAdminPoliciesQuery } from '../lib/policies';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';

/**
 * Provides conservative document metadata for the `policies` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('policies');
}

export const clientLoader = createAdminPrefetchLoader(() => ({
  warmup: [adminPoliciesQueryOptions()],
}));

/**
 * Renders the read-only policy catalog for the `policies` administrative area.
 *
 * @returns The effective platform rules with a policy detail panel.
 */
export default function PoliciesRoute() {
  const query = useAdminPoliciesQuery();
  const [params, setParams] = useSearchParams();
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const data = degradation.mode === 'hidden' ? undefined : query.data;
  const policies = data?.policies ?? [];
  const selectedId = params.get('policy');
  const selected = selectedId ? policies.find((policy) => policy.id === selectedId) : policies[0];
  const errorView = query.isError && !data ? describeAdminError(query.error) : undefined;
  const refresh = () => void query.refetch();

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Policies"
        description="Review the operating rules reported by the platform."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            {data ? <AdminLastRefreshed refreshedAt={query.dataUpdatedAt} /> : null}
          </>
        }
        actions={
          !errorView && degradation.mode !== 'stale' ? (
            <AdminButton
              disabled={query.isFetching}
              onClick={refresh}
              type="button"
              variant="outline"
            >
              <RefreshCw
                aria-hidden="true"
                className={query.isFetching ? 'animate-spin' : undefined}
              />
              {query.isFetching ? 'Refreshing…' : 'Refresh'}
            </AdminButton>
          ) : undefined
        }
      />
      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={refresh}
        />
      ) : null}
      {query.isPending && !data ? (
        <div className="grid gap-4 lg:grid-cols-2" role="status" aria-label="Loading policies">
          <span className="sr-only">Loading policies</span>
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      ) : null}
      {errorView ? (
        <AdminSection title="Policies unavailable">
          <AdminCard title={errorView.title} description={errorView.description}>
            {errorView.correlationId ? (
              <p className="text-xs">
                Reference: <CopyableId value={errorView.correlationId} label="correlation ID" />
              </p>
            ) : null}
            {errorView.retryable ? (
              <AdminButton className="mt-4" variant="outline" onClick={refresh}>
                Retry
              </AdminButton>
            ) : null}
          </AdminCard>
        </AdminSection>
      ) : null}
      {data ? (
        policies.length === 0 ? (
          <AdminCard title="No policies available">
            <p className="text-xs text-muted-foreground">
              No operating rules are available to display.
            </p>
          </AdminCard>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <AdminSection title="Current policies">
              <ul className="space-y-2" aria-label="Current policies">
                {policies.map((policy) => (
                  <li key={policy.id}>
                    <AdminButton
                      className="w-full justify-start whitespace-normal text-left"
                      variant={selected?.id === policy.id ? 'secondary' : 'outline'}
                      aria-pressed={selected?.id === policy.id}
                      aria-label={`View ${policy.name}`}
                      onClick={() => {
                        const next = new URLSearchParams(params);
                        next.set('policy', policy.id);
                        next.delete('from');
                        next.delete('to');
                        setParams(next);
                      }}
                    >
                      {policy.name}
                    </AdminButton>
                  </li>
                ))}
              </ul>
            </AdminSection>
            <AdminSection title="Policy details">
              {selected ? (
                <div className="min-w-0 space-y-4">
                  <AdminCard title={selected.name} description={selected.description}>
                    <dl className="grid gap-4 sm:grid-cols-2">
                      {selected.settings.map((setting) => (
                        <div key={setting.key} className="min-w-0">
                          <dt className="text-xs font-normal text-muted-foreground">
                            {setting.label}
                          </dt>
                          <dd className="mt-1 break-words text-lg font-semibold tabular-nums">
                            {setting.value.toLocaleString('en-GB', { maximumFractionDigits: 20 })}{' '}
                            <span className="text-sm font-normal">
                              {setting.value === 1 ? setting.unit.replace(/s$/, '') : setting.unit}
                            </span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <div className="mt-5 space-y-2 border-t pt-4">
                      <h3 className="text-sm font-medium">Applies to</h3>
                      <p className="text-xs text-muted-foreground">{selected.scope}</p>
                      <p className="text-xs text-muted-foreground">
                        Changes to these rules require a platform configuration update. Editing is
                        not available here.
                      </p>
                    </div>
                  </AdminCard>
                  <PolicyHistory key={selected.id} policyId={selected.id} />
                </div>
              ) : (
                <AdminCard title="Policy not found">
                  <p className="text-xs text-muted-foreground">
                    Select an available policy from the list.
                  </p>
                </AdminCard>
              )}
            </AdminSection>
          </div>
        )
      ) : null}
    </AdminPage>
  );
}
