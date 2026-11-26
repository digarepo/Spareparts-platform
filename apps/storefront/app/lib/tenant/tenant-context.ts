/**
 * Tenant resolution for the storefront (STOREUI12-002).
 *
 * @remarks
 * - The API enforces tenant context on catalog reads (`x-tenant-id`).
 * - Resolution order: `?tenant=` URL param → `VITE_TENANT_ID` env → none.
 * - When unresolved, catalog surfaces render an explicit degraded state
 *   rather than fabricating products.
 */

export function resolveTenantId(locationSearch?: string): string | undefined {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(locationSearch ?? window.location.search);
    const fromUrl = params.get('tenant');
    if (fromUrl) return fromUrl;
  }
  const fromEnv = import.meta.env?.VITE_TENANT_ID as string | undefined;
  return fromEnv && fromEnv.length > 0 ? fromEnv : undefined;
}
