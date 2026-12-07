/**
 * Defines the read-only platform roles and permissions route.
 *
 * @remarks
 * - **Scope:** platform-admin roles and permissions matrix.
 * - **Authority:** validated read-only roles-list API responses.
 * - **Invariants:** the matrix is read-only because no backend role-edit boundary exists, no permission grants are implied, and unavailable data is never fabricated.
 */

import { useState } from 'react';
import { RefreshCw, ShieldCheck, Users } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';

import type { Route } from './+types/roles';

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
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { getAdminRouteMeta } from '../lib/navigation';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import { adminRolesQueryOptions, useAdminRolesQuery } from '../lib/staff';

/**
 * Provides conservative document metadata for the `roles` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('roles');
}

/** Warms up the read-only roles-list query without hiding guarded failures behind a loader error. */
export const clientLoader = createAdminPrefetchLoader(() => ({
  warmup: [adminRolesQueryOptions()],
}));

/**
 * Renders the read-only platform roles and permissions matrix.
 *
 * @returns The platform role list with a permission detail panel inside the shared admin shell.
 */
export default function RolesRoute() {
  const query = useAdminRolesQuery();
  const [selectedRoleCode, setSelectedRoleCode] = useState<string | null>(null);
  const roles = query.data?.roles ?? [];
  const selectedRole =
    roles.find((role) => role.code === selectedRoleCode) ?? roles[0] ?? undefined;
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const errorView = query.isError && !query.data ? describeAdminError(query.error) : undefined;
  const showHeaderRefresh = !errorView && degradation.mode !== 'stale';

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Roles & permissions"
        description="Read-only platform role and permission reference. Role edits require a backend governance boundary that does not exist yet."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            <Badge variant="secondary">Platform scope</Badge>
            <AdminLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          showHeaderRefresh ? (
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
          ) : undefined
        }
      />

      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={() => void query.refetch()}
        />
      ) : null}

      {query.isPending && !query.data ? (
        <div className="space-y-6" role="status" aria-label="Loading roles and permissions">
          <span className="sr-only">Loading roles and permissions</span>
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-56" />
            <Skeleton className="h-56" />
          </div>
        </div>
      ) : null}

      {errorView ? (
        <AdminSection
          title="Roles unavailable"
          description="No replacement or guessed role information is shown."
        >
          <AdminCard
            title={errorView.title}
            description={errorView.description}
            icon={<ShieldCheck aria-hidden="true" />}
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
        </AdminSection>
      ) : null}

      {query.data ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <AdminSection
            title="Platform roles"
            description="Select a role to inspect its permission grants and current assignment count."
          >
            {roles.length === 0 ? (
              <AdminCard icon={<ShieldCheck aria-hidden="true" />} title="No platform roles">
                <p className="text-xs text-muted-foreground">
                  No platform-scope roles are currently defined.
                </p>
              </AdminCard>
            ) : (
              <ul className="grid gap-2">
                {roles.map((role) => {
                  const selected = selectedRole?.code === role.code;
                  return (
                    <li key={role.code}>
                      <button
                        aria-pressed={selected}
                        className={
                          selected
                            ? 'w-full rounded-xl border border-primary bg-card p-3 text-left ring-1 ring-primary/20'
                            : 'w-full rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted/40'
                        }
                        onClick={() => setSelectedRoleCode(role.code)}
                        type="button"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-medium">{role.name}</p>
                          <Badge variant="secondary">
                            {role.memberCount} {role.memberCount === 1 ? 'member' : 'members'}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs break-all text-muted-foreground">
                          <code className="font-mono">{role.code}</code>
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </AdminSection>

          <AdminSection
            title="Role detail"
            description="Permission grants for the selected platform role. This reference is read-only."
          >
            {selectedRole ? (
              <AdminCard
                description={selectedRole.description ?? 'No description recorded.'}
                icon={<Users aria-hidden="true" />}
                title={selectedRole.name}
              >
                <p className="mb-3 text-xs break-all text-muted-foreground">
                  <code className="font-mono">{selectedRole.code}</code>
                  <span className="mx-2">·</span>
                  {selectedRole.memberCount} {selectedRole.memberCount === 1 ? 'member' : 'members'}
                </p>
                {selectedRole.permissions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    This role currently grants no platform permissions.
                  </p>
                ) : (
                  <ul className="grid gap-2">
                    {selectedRole.permissions.map((permission) => (
                      <li className="rounded-lg border px-3 py-2" key={permission.code}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <code className="font-mono text-xs font-medium break-all">
                            {permission.code}
                          </code>
                          <Badge variant="outline">{permission.action}</Badge>
                        </div>
                        {permission.description ? (
                          <p className="mt-1 text-xs break-words text-muted-foreground">
                            {permission.description}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </AdminCard>
            ) : (
              <AdminCard icon={<Users aria-hidden="true" />} title="No role selected">
                <p className="text-xs text-muted-foreground">
                  Select a platform role to inspect its permission grants.
                </p>
              </AdminCard>
            )}
          </AdminSection>
        </div>
      ) : null}
    </AdminPage>
  );
}
