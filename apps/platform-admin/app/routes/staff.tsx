/**
 * Defines the guarded `staff` admin route module.
 *
 * @remarks
 * The leaf feature is intentionally a placeholder until its dedicated implementation task.
 * Access is enforced by the parent guarded layout before this module renders.
 */

import type { Route } from './+types/staff';

import { AdminRoutePlaceholderPage } from '../components/page';
import { getAdminRouteMeta } from '../lib/navigation';

/**
 * Provides conservative document metadata for the `staff` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('staff');
}

/**
 * Renders the guarded placeholder for the `staff` administrative area.
 *
 * @returns The route placeholder composed from the authoritative inventory.
 */
export default function StaffRoute() {
  return <AdminRoutePlaceholderPage routeId="staff" />;
}
