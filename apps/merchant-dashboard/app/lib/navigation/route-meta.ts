/**
 * Builds conservative document metadata for inventory-backed merchant-dashboard routes.
 *
 * @remarks
 * Detail-route metadata intentionally uses stable route titles rather than record identifiers,
 * avoiding unnecessary exposure of path parameters in browser history or shared screenshots.
 */

import { getMerchantPageRouteById, type MerchantPageRouteDefinition } from './route-inventory';

/**
 * Formats a page title using the consistent merchant-dashboard document-title suffix.
 *
 * @param title - Inventory-backed page title without the application suffix.
 * @returns The complete document title.
 */
export function formatMerchantDocumentTitle(title: string) {
  return `${title} | Merchant Dashboard`;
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
 *   return getMerchantRouteMeta('tenants');
 * }
 * ```
 */
export function getMerchantRouteMeta(routeId: MerchantPageRouteDefinition['id']) {
  const route = getMerchantPageRouteById(routeId);
  if (!route) throw new Error(`Unknown merchant route identifier: ${routeId}`);

  return [
    { title: formatMerchantDocumentTitle(route.title) },
    { name: 'description', content: route.description },
  ];
}
