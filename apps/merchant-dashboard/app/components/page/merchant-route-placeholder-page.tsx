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
  getMerchantBreadcrumbsForRoute,
  getMerchantPageRouteById,
  type MerchantPageRouteDefinition,
} from '../../lib/navigation';
import { MerchantBreadcrumbs } from './merchant-breadcrumbs';
import { MerchantCard } from './merchant-card';
import { MerchantPage } from './merchant-page';
import { MerchantPageHeader } from './merchant-page-header';
import { MerchantLastRefreshed } from './merchant-last-refreshed';
import { MerchantSection } from './merchant-section';

const MerchantDataTablePreview = import.meta.env.DEV
  ? lazy(() =>
      import('../data-table/merchant-data-table-preview').then((module) => ({
        default: module.MerchantDataTablePreview,
      })),
    )
  : null;

/**
 * Properties for the temporary guarded route placeholder.
 */
export interface MerchantRoutePlaceholderPageProps {
  /** Stable page-route identifier from the authoritative route inventory. */
  routeId: MerchantPageRouteDefinition['id'];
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
export function MerchantRoutePlaceholderPage({ routeId }: MerchantRoutePlaceholderPageProps) {
  const route = getMerchantPageRouteById(routeId);
  if (!route) throw new Error(`Unknown merchant route identifier: ${routeId}`);
  const breadcrumbs = getMerchantBreadcrumbsForRoute(routeId);
  const previewVariant =
    routeId === 'tenants' || routeId === 'staff' || routeId === 'audit' ? routeId : undefined;

  return (
    <MerchantPage>
      {breadcrumbs.length > 1 ? <MerchantBreadcrumbs items={breadcrumbs} /> : null}
      <MerchantPageHeader
        eyebrow="Merchant workspace"
        title={route.title}
        description={route.description}
        metadata={
          <>
            <Badge variant="secondary">Route guarded</Badge>
            <Badge variant="secondary">Implementation pending</Badge>
            <MerchantLastRefreshed refreshedAt={null} />
          </>
        }
      />

      <MerchantSection title="Route boundary established">
        <MerchantCard
          icon={<ShieldCheck className="size-4" aria-hidden="true" />}
          tone="muted"
          title="Protected merchant area"
          description="This route is registered in the authoritative inventory and renders only after merchant authentication and exact permission checks succeed. Operational content will be added by the leaf-route implementation task."
          footer={`Path: ${route.path} · Required permission: ${route.access.action}:${route.access.resource}`}
        />
      </MerchantSection>

      {import.meta.env.DEV && previewVariant ? (
        <MerchantSection
          title="Data table interaction preview"
          description="Development-only synthetic records exercise responsive cards, horizontal overflow, filtering, sorting, column visibility, and pagination. These rows are not live operational data."
        >
          <Suspense fallback={null}>
            {MerchantDataTablePreview ? (
              <MerchantDataTablePreview variant={previewVariant} />
            ) : null}
          </Suspense>
        </MerchantSection>
      ) : null}
    </MerchantPage>
  );
}
