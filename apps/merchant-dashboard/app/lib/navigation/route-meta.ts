/**
 * Builds conservative document metadata for inventory-backed platform-admin routes.
 *
 * @remarks
 * Detail-route metadata intentionally uses stable route titles rather than record identifiers,
 * avoiding unnecessary exposure of path parameters in browser history or shared screenshots.
 */

import { getAdminPageRouteById, type MerchantPageRouteDefinition } from './route-inventory';

/**
 * Formats a page title using the consistent platform-admin document-title suffix.
 *
 * @param title - Inventory-backed page title without the application suffix.
 * @returns The complete document title.
 */
export function formatAdminDocumentTitle(title: string) {
  return `${title} | Platform Administration`;
}

/**
 * Returns title and description metadata for an inventory-backed admin route.
 *
 * @param routeId - Stable page-route identifier from the authoritative inventory.
 * @returns React Router metadata descriptors for the route.
 *
 * @throws {Error} Thrown when the identifier is missing from the authoritative inventory.
 *
 * @example
 * ```ts
 * export function meta() {
 *   return getAdminRouteMeta('tenants');
 * }
 * ```
 */
export function getAdminRouteMeta(routeId: MerchantPageRouteDefinition['id']) {
  const route = getAdminPageRouteById(routeId);
  if (!route) throw new Error(`Unknown admin route identifier: ${routeId}`);

  return [
    { title: formatAdminDocumentTitle(route.title) },
    { name: 'description', content: route.description },
  ];
}
