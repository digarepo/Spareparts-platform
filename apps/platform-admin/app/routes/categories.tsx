/**
 * Platform shared category management route.
 *
 * @remarks
 * - **Scope:** platform-admin catalog reference governance (Domain I).
 * - **Authority:** validated admin catalog taxonomy API responses.
 * - **Invariants:** shared categories are platform reference structure, every
 *   mutation carries a mandatory governance reason, deactivation is soft and
 *   stays visible, tenant-owned classifications never appear here, and empty
 *   or failed states are never hidden behind fabricated rows.
 */

import { useState } from 'react';
import { FolderTree, Plus, RefreshCw } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import type { AdminTaxonomyNode } from '@spareparts/contracts/catalog';

import type { Route } from './+types/categories';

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
import { adminQueryKeys } from '../lib/query/keys';
import { apiClient } from '../lib/api';
import { AdminTaxonomyListResponseSchema } from '@spareparts/contracts/catalog';
import {
  buildTaxonomyTree,
  useSharedTaxonomiesQuery,
  type TaxonomyTreeNode,
} from '../lib/catalog-reference';
import {
  TaxonomyActionDialog,
  type TaxonomyAction,
} from '../components/catalog-reference/taxonomy-action-dialog';

export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('categories');
}

/** Warms up the shared taxonomy list without hiding guarded failures behind a loader error. */
export const clientLoader = createAdminPrefetchLoader(() => ({
  warmup: [
    {
      queryKey: adminQueryKeys.catalogReference(),
      queryFn: () =>
        apiClient.get('/admin/catalog/taxonomies', {
          schema: AdminTaxonomyListResponseSchema,
          auth: 'required',
        }),
      staleTime: 15_000,
    },
  ],
}));

export default function CategoriesRoute() {
  const { state } = usePlatformAuth();
  const permissions = state.status === 'authenticated' ? state.user.permissions : [];
  const mayAct = can(permissions, 'act', 'catalog-reference');

  const [action, setAction] = useState<TaxonomyAction | null>(null);
  const query = useSharedTaxonomiesQuery();
  const taxonomies = query.data?.taxonomies ?? [];
  const tree = buildTaxonomyTree(taxonomies);
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const errorView = query.isError && !query.data ? describeAdminError(query.error) : undefined;

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Shared categories"
        description="Hierarchical product categories shared by every merchant. Categories are platform reference data; merchants classify their products against them."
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
              <AdminButton
                type="button"
                onClick={() => setAction({ kind: 'create', parent: null })}
              >
                <Plus aria-hidden="true" />
                New root category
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
        title="Category tree"
        description="Deactivated categories remain visible for audit honesty but no longer accept new classifications."
      >
        {query.isPending && !query.data ? (
          <div className="space-y-2" role="status" aria-label="Loading shared categories">
            <span className="sr-only">Loading shared categories</span>
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : null}

        {errorView ? (
          <AdminCard
            title={errorView.title}
            description={errorView.description}
            icon={<FolderTree aria-hidden="true" />}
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

        {query.data && taxonomies.length === 0 ? (
          <AdminCard
            title="No shared categories exist"
            description="Merchants cannot classify products until the platform establishes shared categories. Create the root categories of the automotive parts hierarchy."
            icon={<FolderTree aria-hidden="true" />}
          >
            {mayAct ? (
              <AdminButton
                className="mt-4"
                type="button"
                onClick={() => setAction({ kind: 'create', parent: null })}
              >
                <Plus aria-hidden="true" />
                New root category
              </AdminButton>
            ) : null}
          </AdminCard>
        ) : null}

        {tree.length > 0 ? (
          <div className="rounded-lg border">
            <ul className="divide-y" aria-label="Shared category tree">
              {tree.map((entry) => (
                <TaxonomyTreeRow
                  key={entry.node.id}
                  entry={entry}
                  depth={0}
                  mayAct={mayAct}
                  onAction={setAction}
                />
              ))}
            </ul>
          </div>
        ) : null}
      </AdminSection>

      {action ? <TaxonomyActionDialog action={action} onClose={() => setAction(null)} /> : null}
    </AdminPage>
  );
}

function TaxonomyTreeRow({
  entry,
  depth,
  mayAct,
  onAction,
}: {
  entry: TaxonomyTreeNode;
  depth: number;
  mayAct: boolean;
  onAction: (action: TaxonomyAction) => void;
}) {
  const { node } = entry;
  const deactivated = node.deletedAt !== null;
  return (
    <>
      <li className="flex flex-wrap items-center gap-2 px-3 py-2" aria-label={node.label}>
        <span
          className="flex min-w-0 flex-1 items-center gap-2"
          style={{ paddingInlineStart: `${depth * 1.5}rem` }}
        >
          <FolderTree aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span
            className={`min-w-0 truncate text-sm ${deactivated ? 'text-muted-foreground line-through' : 'font-medium'}`}
          >
            {node.label}
          </span>
          {deactivated ? <Badge variant="secondary">Deactivated</Badge> : null}
          {node.sortOrder !== null ? (
            <span className="text-xs text-muted-foreground">order {node.sortOrder}</span>
          ) : null}
        </span>
        {mayAct && !deactivated ? (
          <span className="flex shrink-0 items-center gap-2">
            <AdminButton
              type="button"
              variant="outline"
              onClick={() => onAction({ kind: 'create', parent: node })}
            >
              Add child
            </AdminButton>
            <AdminButton
              type="button"
              variant="outline"
              onClick={() => onAction({ kind: 'edit', node })}
            >
              Edit
            </AdminButton>
            <AdminButton
              type="button"
              variant="outline"
              onClick={() => onAction({ kind: 'deactivate', node })}
            >
              Deactivate
            </AdminButton>
          </span>
        ) : null}
      </li>
      {entry.children.map((child) => (
        <TaxonomyTreeRow
          key={child.node.id}
          entry={child}
          depth={depth + 1}
          mayAct={mayAct}
          onAction={onAction}
        />
      ))}
    </>
  );
}
