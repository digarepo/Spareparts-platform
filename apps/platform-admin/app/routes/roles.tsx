/**
 * Defines the guarded `roles` admin route module.
 *
 * @remarks
 * The leaf feature is intentionally a placeholder until its dedicated implementation task.
 * Access is enforced by the parent guarded layout before this module renders.
 */

import type { Route } from './+types/roles';

import { AdminRoutePlaceholderPage } from '../components/page';
import { getAdminRouteMeta } from '../lib/navigation';

/**
 * Provides conservative document metadata for the `roles` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('roles');
}

/**
 * Renders the guarded placeholder for the `roles` administrative area.
 *
 * @returns The route placeholder composed from the authoritative inventory.
 */
export default function RolesRoute() {
  return <AdminRoutePlaceholderPage routeId="roles" />;
}
