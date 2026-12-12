/**
 * Renders temporary guarded placeholders for inventory routes whose leaf features are not yet implemented.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** the authoritative admin route inventory.
 * - **Invariants:** placeholders never imply live operational data and never bypass route guards.
 */

import { lazy, Suspense } from 'react';
import { ShieldCheck } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';

import {
  getAdminBreadcrumbsForRoute,
  getAdminPageRouteById,
  type AdminPageRouteDefinition,
} from '../../lib/navigation';
import { AdminBreadcrumbs } from './admin-breadcrumbs';
import { AdminCard } from './admin-card';
import { AdminPage } from './admin-page';
import { AdminPageHeader } from './admin-page-header';
import { AdminLastRefreshed } from './admin-last-refreshed';
import { AdminSection } from './admin-section';

const AdminDataTablePreview = import.meta.env.DEV
  ? lazy(() =>
      import('../data-table/admin-data-table-preview').then((module) => ({
        default: module.AdminDataTablePreview,
      })),
    )
  : null;

/**
 * Properties for the temporary guarded route placeholder.
 */
export interface AdminRoutePlaceholderPageProps {
  /** Stable page-route identifier from the authoritative route inventory. */
  routeId: AdminPageRouteDefinition['id'];
}

/**
 * Renders a safe placeholder for an inventory route that is guarded but not feature-complete.
 *
 * @param props - Component props.
 * @param props.routeId - Stable page-route identifier from the authoritative route inventory.
 * @returns A guarded placeholder page using the inventory title, description, and access metadata.
 *
 * @throws {Error} Thrown when the identifier is missing from the authoritative inventory.
 *
 * @remarks
 * This component is intentionally temporary. Leaf-route tasks replace it with validated live
 * operational data and explicit degraded states.
 */
export function AdminRoutePlaceholderPage({ routeId }: AdminRoutePlaceholderPageProps) {
  const route = getAdminPageRouteById(routeId);
  if (!route) throw new Error(`Unknown admin route identifier: ${routeId}`);
  const breadcrumbs = getAdminBreadcrumbsForRoute(routeId);
  const previewVariant =
    routeId === 'tenants' || routeId === 'staff' || routeId === 'audit' ? routeId : undefined;

  return (
    <AdminPage>
      {breadcrumbs.length > 1 ? <AdminBreadcrumbs items={breadcrumbs} /> : null}
      <AdminPageHeader
        eyebrow="Platform administration"
        title={route.title}
        description={route.description}
        metadata={
          <>
            <Badge variant="secondary">Route guarded</Badge>
            <Badge variant="secondary">Implementation pending</Badge>
            <AdminLastRefreshed refreshedAt={null} />
          </>
        }
      />

      <AdminSection title="Route boundary established">
        <AdminCard
          icon={<ShieldCheck className="size-4" aria-hidden="true" />}
          tone="muted"
          title="Protected administrative area"
          description="This route is registered in the authoritative inventory and renders only after platform authentication and exact permission checks succeed. Operational content will be added by the leaf-route implementation task."
          footer={`Path: ${route.path} · Required permission: ${route.access.action}:${route.access.resource}`}
        />
      </AdminSection>

      {import.meta.env.DEV && previewVariant ? (
        <AdminSection
          title="Data table interaction preview"
          description="Development-only synthetic records exercise responsive cards, horizontal overflow, filtering, sorting, column visibility, and pagination. These rows are not live operational data."
        >
          <Suspense fallback={null}>
            {AdminDataTablePreview ? <AdminDataTablePreview variant={previewVariant} /> : null}
          </Suspense>
        </AdminSection>
      ) : null}
    </AdminPage>
  );
}
