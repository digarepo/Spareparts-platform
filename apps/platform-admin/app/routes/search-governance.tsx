/**
 * Defines the guarded `search-governance` admin route module.
 *
 * @remarks
 * The leaf feature is intentionally a placeholder until its dedicated implementation task.
 * Access is enforced by the parent guarded layout before this module renders.
 */

import type { Route } from './+types/search-governance';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Input } from '@spareparts/ui/components/ui/input';
import { Field, FieldLabel } from '@spareparts/ui/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import { SearchConfigurationQuerySchema } from '@spareparts/contracts/search';
import {
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminButton,
  CopyableId,
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { SearchGovernanceAction, type SearchAction } from '../components/search-governance-actions';
import { usePlatformAuth } from '../lib/auth/platform-auth-context';
import { searchHealthOptions, useSearchConfiguration } from '../lib/search-governance';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import { getAdminRouteMeta } from '../lib/navigation';

/**
 * Provides conservative document metadata for the `search-governance` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('search-governance');
}

/**
 * Renders the guarded placeholder for the `search-governance` administrative area.
 *
 * @returns The route placeholder composed from the authoritative inventory.
 */
export const clientLoader = createAdminPrefetchLoader(() => ({ warmup: [searchHealthOptions()] }));

export default function SearchGovernanceRoute() {
  const { state } = usePlatformAuth();
  const canAct =
    state.status === 'authenticated' && state.user.permissions.includes('act:search-governance');
  const health = useQuery(searchHealthOptions());
  const [scope, setScope] = useState<'global' | 'tenant'>('global');
  const [tenantId, setTenantId] = useState('');
  const validScope = SearchConfigurationQuerySchema.safeParse({
    scope,
    ...(scope === 'tenant' ? { tenantId } : {}),
  }).success;
  const configuration = useSearchConfiguration(
    scope,
    scope === 'tenant' ? tenantId : '',
    validScope,
  );
  const [action, setAction] = useState<SearchAction>();
  const healthDegradation = evaluateAdminDataDegradation(
    health.isError ? health.error : undefined,
    Boolean(health.data),
  );
  const configDegradation = evaluateAdminDataDegradation(
    configuration.isError ? configuration.error : undefined,
    Boolean(configuration.data),
  );
  const healthData = healthDegradation.mode === 'hidden' ? undefined : health.data;
  const configData =
    !validScope || configDegradation.mode === 'hidden' ? undefined : configuration.data;
  const denied = healthDegradation.mode === 'hidden' || configDegradation.mode === 'hidden';
  const canChange = canAct && !denied;
  const errorCard = (error: unknown, retry: () => void) => {
    const view = describeAdminError(error);
    return (
      <div role="alert">
        <p className="text-sm font-medium">{view.title}</p>
        <p className="text-xs text-muted-foreground">{view.description}</p>
        {view.correlationId ? (
          <p className="mt-2 text-xs">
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
  };
  return (
    <AdminPage>
      <AdminPageHeader
        title="Search governance"
        eyebrow="Platform administration"
        description="Review search health and manage how products are discovered."
        metadata={
          healthData ? <AdminLastRefreshed refreshedAt={health.dataUpdatedAt} /> : undefined
        }
        actions={
          <AdminButton
            variant="outline"
            disabled={health.isFetching || configuration.isFetching}
            onClick={() => {
              void health.refetch();
              if (validScope) void configuration.refetch();
            }}
          >
            {health.isFetching || configuration.isFetching ? 'Refreshing…' : 'Refresh'}
          </AdminButton>
        }
      />
      <AdminCard
        title="Product index health"
        description="Search indexes update separately from product records."
      >
        {health.isPending ? (
          <div role="status" aria-label="Loading search health">
            <Skeleton className="h-24" />
            <span className="sr-only">Loading search health</span>
          </div>
        ) : null}
        {healthDegradation.mode === 'stale' ? (
          <AdminDataDegradedBanner
            degradation={healthDegradation}
            dataUpdatedAt={health.dataUpdatedAt}
            onRetry={() => void health.refetch()}
          />
        ) : null}
        {health.isError && !healthData
          ? errorCard(health.error, () => void health.refetch())
          : null}
        {healthData ? (
          <div className="space-y-4">
            {healthData.warnings.length ? (
              <p
                role="status"
                className="rounded-lg border border-warning-border bg-warning p-3 text-xs text-warning-foreground"
              >
                Search availability could not be verified. Index records below are the last recorded
                state.
              </p>
            ) : null}
            {healthData.provider === 'postgres' ? (
              <p className="rounded-lg border p-3 text-xs text-muted-foreground">
                The PostgreSQL search provider is active. Search reads product records directly, so
                there is no separate index to build, rebuild, or drop. Any index records shown here
                are historical entries from earlier Elasticsearch operation.
              </p>
            ) : null}
            {healthData.indexes.length === 0 && healthData.provider === 'elasticsearch' ? (
              <p className="text-xs text-muted-foreground">
                No product indexes have been recorded.
              </p>
            ) : null}
            {healthData.indexes.length > 0 ? (
              <ul className="grid gap-3 lg:grid-cols-2" aria-label="Search indexes">
                {healthData.indexes.map((index) => (
                  <li key={index.id} className="min-w-0 space-y-2 rounded-lg border p-4">
                    <p className="break-all text-sm font-medium">
                      {index.indexName} · Version {index.version}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Badge
                        variant={
                          index.rebuildState === 'ready'
                            ? 'success'
                            : index.rebuildState === 'failed'
                              ? 'destructive'
                              : 'warning'
                        }
                      >
                        {index.rebuildState === 'ready'
                          ? 'Ready'
                          : index.rebuildState === 'failed'
                            ? 'Failed'
                            : 'Building'}
                      </Badge>
                      <Badge variant={index.active ? 'success' : 'neutral'}>
                        {index.active ? 'Active' : 'Inactive'}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Last rebuilt: <ActivityTimestamp value={index.lastRebuildAt} />
                    </p>
                    <p className="break-all font-mono text-xs text-muted-foreground">
                      Mapping: {index.mappingHash}
                    </p>
                  </li>
                ))}
              </ul>
            ) : null}
            {healthData.provider === 'elasticsearch' ? (
              <div className="flex flex-col items-start gap-3 border-t pt-4">
                <p className="break-all text-xs">
                  Next rebuild:{' '}
                  <span className="font-mono">{healthData.reindexTarget.physicalIndexName}</span>
                </p>
                {healthData.reindexTarget.building ? (
                  <p role="status" className="text-xs text-muted-foreground">
                    A rebuild is already in progress. Refresh to check its status.
                  </p>
                ) : null}
                {canAct ? (
                  <AdminButton
                    variant="outline"
                    disabled={
                      !canChange ||
                      healthDegradation.mode !== 'none' ||
                      healthData.reindexTarget.building ||
                      healthData.warnings.length > 0 ||
                      health.isFetching
                    }
                    onClick={() =>
                      setAction({ kind: 'reindex', target: { ...healthData.reindexTarget } })
                    }
                  >
                    Reindex product search
                  </AdminButton>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </AdminCard>
      <AdminCard
        title="Synonyms and relevance weights"
        description="Global defaults apply across search. Tenant overrides apply only to that tenant’s signed-in search."
      >
        <div className="mb-5 grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="search-config-scope">Configuration scope</FieldLabel>
            <Select value={scope} onValueChange={(value) => setScope(value as 'global' | 'tenant')}>
              <SelectTrigger id="search-config-scope" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="global">Global</SelectItem>
                <SelectItem value="tenant">Tenant override</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {scope === 'tenant' ? (
            <Field>
              <FieldLabel htmlFor="search-config-tenant">Tenant ID</FieldLabel>
              <Input
                id="search-config-tenant"
                value={tenantId}
                onChange={(event) => setTenantId(event.target.value.trim())}
                aria-invalid={!validScope}
                aria-describedby="search-config-tenant-help"
              />
              <p
                id="search-config-tenant-help"
                className={`text-xs ${validScope ? 'text-muted-foreground' : 'text-destructive'}`}
              >
                Enter the tenant’s full ID to load its overrides.
              </p>
            </Field>
          ) : null}
        </div>
        {validScope && configuration.isPending ? (
          <div role="status" aria-label="Loading search configuration">
            <Skeleton className="h-24" />
            <span className="sr-only">Loading search configuration</span>
          </div>
        ) : null}
        {validScope && configDegradation.mode === 'stale' ? (
          <AdminDataDegradedBanner
            degradation={configDegradation}
            dataUpdatedAt={configuration.dataUpdatedAt}
            onRetry={() => void configuration.refetch()}
          />
        ) : null}
        {validScope && configuration.isError && !configData
          ? errorCard(configuration.error, () => void configuration.refetch())
          : null}
        {configData ? (
          <div className="space-y-4">
            <AdminLastRefreshed refreshedAt={configuration.dataUpdatedAt} />
            {canAct ? (
              <div className="flex flex-wrap gap-2">
                <AdminButton
                  variant="outline"
                  disabled={!canChange || configDegradation.mode !== 'none'}
                  onClick={() =>
                    setAction({
                      kind: 'synonym',
                      scope,
                      ...(scope === 'tenant' ? { tenantId } : {}),
                    })
                  }
                >
                  Add synonym group
                </AdminButton>
                <AdminButton
                  variant="outline"
                  disabled={!canChange || configDegradation.mode !== 'none'}
                  onClick={() =>
                    setAction({
                      kind: 'weight',
                      scope,
                      ...(scope === 'tenant' ? { tenantId } : {}),
                      configuration: configData.configurations.find(
                        (item) => item.configType === 'weight',
                      ),
                    })
                  }
                >
                  Set relevance weights
                </AdminButton>
              </div>
            ) : null}
            {!configData.configurations.length ? (
              <p className="text-xs text-muted-foreground">
                No overrides are recorded for this scope. Inherited or default search settings
                apply.
              </p>
            ) : (
              <ul className="space-y-3" aria-label="Search configuration">
                {configData.configurations.map((item) => (
                  <li key={item.id} className="min-w-0 space-y-3 rounded-lg border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="break-all text-sm font-medium">
                        {item.configType === 'synonym' ? item.key : 'Product field weights'}
                      </p>
                      <Badge variant="secondary">Version {item.version}</Badge>
                    </div>
                    <p className="break-words text-xs">
                      {item.configType === 'synonym'
                        ? item.terms.join(', ')
                        : Object.entries(item.weights)
                            .map(([field, weight]) => `${field}: ${weight}`)
                            .join(', ')}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Saved <ActivityTimestamp value={item.createdAt} />
                    </p>
                    {canAct ? (
                      <AdminButton
                        variant="outline"
                        disabled={!canChange || configDegradation.mode !== 'none'}
                        onClick={() =>
                          setAction({
                            kind: item.configType,
                            scope,
                            ...(scope === 'tenant' ? { tenantId } : {}),
                            configuration: item,
                          })
                        }
                      >
                        Edit {item.configType === 'synonym' ? 'synonyms' : 'weights'}
                      </AdminButton>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {configData.hasMore ? (
              <p role="status" className="text-xs text-muted-foreground">
                Showing the first 100 configuration groups for this scope.
              </p>
            ) : null}
          </div>
        ) : null}
      </AdminCard>
      {action && canChange ? (
        <SearchGovernanceAction action={action} onClose={() => setAction(undefined)} />
      ) : null}
    </AdminPage>
  );
}
