/**
 * Defines the guarded `audit-detail` admin route module.
 *
 * @remarks
 * The leaf feature is intentionally a placeholder until its dedicated implementation task.
 * Access is enforced by the parent guarded layout before this module renders.
 */

import type { Route } from './+types/audit-detail';

import { AdminRoutePlaceholderPage } from '../components/page';
import { getAdminRouteMeta } from '../lib/navigation';

/**
 * Provides conservative document metadata for the `audit-detail` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('audit-detail');
}

/**
 * Renders the guarded placeholder for the `audit-detail` administrative area.
 *
 * @returns The route placeholder composed from the authoritative inventory.
 */
export default function AuditDetailRoute() {
  return <AdminRoutePlaceholderPage routeId="audit-detail" />;
}
