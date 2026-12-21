/**
 * Platform vehicle reference management route.
 *
 * @remarks
 * - **Scope:** platform-admin fitment reference governance (Domain AO).
 * - **Authority:** validated admin fitment API responses.
 * - **Invariants:** definitions are shared platform reference data, every
 *   mutation carries a mandatory governance reason, corrections refine
 *   definitions rather than rewriting referenced history, and empty or failed
 *   states are never hidden behind fabricated rows.
 */

import { useState } from 'react';
import { CarFront, Plus, RefreshCw, Search } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Input } from '@spareparts/ui/components/ui/input';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@spareparts/ui/components/ui/table';
import type { Vehicle } from '@spareparts/contracts/fitment';

import type { Route } from './+types/fitment';

import {
  AdminButton,
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
  CopyableId,
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { usePlatformAuth } from '../lib/auth';
import { can } from '../lib/auth/permissions';
import { getAdminRouteMeta } from '../lib/navigation';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import { useVehiclesQuery, vehiclesQueryOptions } from '../lib/fitment';
import {
  VehicleActionDialog,
  type VehicleAction,
} from '../components/fitment/vehicle-action-dialog';

export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('fitment');
}

/** Warms up the unfiltered vehicle list without hiding guarded failures behind a loader error. */
export const clientLoader = createAdminPrefetchLoader(() => ({
  warmup: [vehiclesQueryOptions({})],
}));

function vehicleYearsLabel(vehicle: Vehicle): string {
  return vehicle.yearStart === vehicle.yearEnd
    ? String(vehicle.yearStart)
    : `${vehicle.yearStart} to ${vehicle.yearEnd}`;
}

export default function FitmentRoute() {
  const { state } = usePlatformAuth();
  const permissions = state.status === 'authenticated' ? state.user.permissions : [];
  const mayAct = can(permissions, 'act', 'fitment-reference');

  const [makeFilter, setMakeFilter] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [appliedFilters, setAppliedFilters] = useState<{ make?: string; model?: string }>({});
  const [action, setAction] = useState<VehicleAction | null>(null);

  const query = useVehiclesQuery(appliedFilters);
  const vehicles = query.data?.vehicles ?? [];
  const total = query.data?.total ?? 0;
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const errorView = query.isError && !query.data ? describeAdminError(query.error) : undefined;
  const isFiltered = Boolean(appliedFilters.make || appliedFilters.model);

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Vehicle reference"
        description="Shared vehicle definitions used for fitment compatibility. Definitions are platform reference data; corrections create governed refinements."
        metadata={
          <>
            <Badge variant="secondary">Shared reference data</Badge>
            <Badge variant="secondary">Platform scope</Badge>
            <AdminLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          <>
            <AdminButton
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
              type="button"
              variant="outline"
            >
              <RefreshCw
                aria-hidden="true"
                className={query.isFetching ? 'animate-spin' : undefined}
              />
              {query.isFetching ? 'Refreshing…' : 'Refresh'}
            </AdminButton>
            {mayAct ? (
              <AdminButton type="button" onClick={() => setAction({ kind: 'create' })}>
                <Plus aria-hidden="true" />
                New vehicle definition
              </AdminButton>
            ) : undefined}
          </>
        }
      />

      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={() => void query.refetch()}
        />
      ) : null}

      <AdminSection
        title="Definitions"
        description="Search by make or model text. Matching is case-insensitive; model matching is partial."
      >
        <form
          className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            setAppliedFilters({
              ...(makeFilter.trim() ? { make: makeFilter.trim() } : {}),
              ...(modelFilter.trim() ? { model: modelFilter.trim() } : {}),
            });
          }}
        >
          <div className="grid gap-1.5">
            <label className="text-xs font-medium" htmlFor="fitment-filter-make">
              Make
            </label>
            <Input
              id="fitment-filter-make"
              value={makeFilter}
              onChange={(event) => setMakeFilter(event.target.value)}
              placeholder="Toyota"
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <label className="text-xs font-medium" htmlFor="fitment-filter-model">
              Model
            </label>
            <Input
              id="fitment-filter-model"
              value={modelFilter}
              onChange={(event) => setModelFilter(event.target.value)}
              placeholder="Corolla"
              autoComplete="off"
            />
          </div>
          <AdminButton type="submit" variant="outline" disabled={query.isFetching}>
            <Search aria-hidden="true" />
            Search
          </AdminButton>
        </form>

        {query.isPending && !query.data ? (
          <div className="space-y-2" role="status" aria-label="Loading vehicle definitions">
            <span className="sr-only">Loading vehicle definitions</span>
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : null}

        {errorView ? (
          <AdminCard
            title={errorView.title}
            description={errorView.description}
            icon={<CarFront aria-hidden="true" />}
          >
            {errorView.correlationId ? (
              <p className="text-xs">
                Reference: <CopyableId value={errorView.correlationId} label="correlation ID" />
              </p>
            ) : null}
            {errorView.retryable ? (
              <AdminButton
                className="mt-4"
                onClick={() => void query.refetch()}
                type="button"
                variant="outline"
              >
                Retry
              </AdminButton>
            ) : null}
          </AdminCard>
        ) : null}

        {query.data && vehicles.length === 0 ? (
          <AdminCard
            title={isFiltered ? 'No matching vehicle definitions' : 'No vehicle definitions exist'}
            description={
              isFiltered
                ? 'No shared definition matches these filters. Broaden the search or create the missing definition if it is a common vehicle.'
                : 'The shared vehicle reference is empty. Create definitions for the common vehicles merchants sell parts for.'
            }
            icon={<CarFront aria-hidden="true" />}
          >
            {mayAct && !isFiltered ? (
              <AdminButton
                className="mt-4"
                type="button"
                onClick={() => setAction({ kind: 'create' })}
              >
                <Plus aria-hidden="true" />
                New vehicle definition
              </AdminButton>
            ) : null}
          </AdminCard>
        ) : null}

        {vehicles.length > 0 ? (
          <>
            <p className="mb-2 text-xs text-muted-foreground">
              {total} definition{total === 1 ? '' : 's'}
              {isFiltered ? ' matching the current filters' : ''}
            </p>
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Make</TableHead>
                    <TableHead>Model</TableHead>
                    <TableHead>Generation</TableHead>
                    <TableHead>Years</TableHead>
                    <TableHead>Market variant</TableHead>
                    {mayAct ? <TableHead className="text-right">Actions</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vehicles.map((vehicle) => (
                    <TableRow key={vehicle.id}>
                      <TableCell className="font-medium">{vehicle.make}</TableCell>
                      <TableCell>{vehicle.model}</TableCell>
                      <TableCell>{vehicle.generation || 'Unspecified'}</TableCell>
                      <TableCell>{vehicleYearsLabel(vehicle)}</TableCell>
                      <TableCell>{vehicle.marketVariant || 'Unspecified'}</TableCell>
                      {mayAct ? (
                        <TableCell className="text-right">
                          <AdminButton
                            type="button"
                            variant="outline"
                            onClick={() => setAction({ kind: 'refine', vehicle })}
                          >
                            Refine
                          </AdminButton>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        ) : null}
      </AdminSection>

      {action ? <VehicleActionDialog action={action} onClose={() => setAction(null)} /> : null}
    </AdminPage>
  );
}
