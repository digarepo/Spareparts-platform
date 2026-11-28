/**
 * Defines the guarded `audit` admin route module.
 *
 * @remarks
 * The leaf feature is intentionally a placeholder until its dedicated implementation task.
 * Access is enforced by the parent guarded layout before this module renders.
 */

import type { Route } from './+types/audit';

import { AdminRoutePlaceholderPage } from '../components/page';
import { getAdminRouteMeta } from '../lib/navigation';

/**
 * Provides conservative document metadata for the `audit` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('audit');
}

/**
 * Renders the guarded placeholder for the `audit` administrative area.
 *
 * @returns The route placeholder composed from the authoritative inventory.
 */
export default function AuditRoute() {
  return <AdminRoutePlaceholderPage routeId="audit" />;
}
