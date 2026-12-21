/**
 * Tenant permission taxonomy mirrored from the backend RBAC grants.
 *
 * @remarks
 * Resources match the codes provisioned in `packages/db/ops/tenant-staff-roles.sql`.
 * The `can` helper is deny-by-default: unknown or missing permissions never grant access.
 */
export const TENANT_RESOURCES = [
  'dashboard',
  'catalog',
  'inventory',
  'orders',
  'fulfillment',
  'payments',
  'staff',
  'settings',
  'audit',
  'profile',
  'collections',
  'reverse-collections',
] as const;

export type MerchantResource = (typeof TENANT_RESOURCES)[number];
export type MerchantAction = 'view' | 'act';

export function permissionCodeFor(action: MerchantAction, resource: MerchantResource): string {
  return `${action}:${resource}`;
}

export function createPermissionSet(permissions: readonly string[]): ReadonlySet<string> {
  return new Set(permissions.filter((permission) => permission.trim().length > 0));
}

export function can(
  permissions: readonly string[] | ReadonlySet<string> | undefined,
  action: MerchantAction,
  resource: MerchantResource,
): boolean {
  if (!permissions) return false;
  if (typeof (permissions as ReadonlySet<string>).has === 'function') {
    return (permissions as ReadonlySet<string>).has(permissionCodeFor(action, resource));
  }
  return createPermissionSet(permissions as readonly string[]).has(
    permissionCodeFor(action, resource),
  );
}

export function isTenantResource(value: string): value is MerchantResource {
  return (TENANT_RESOURCES as readonly string[]).includes(value);
}
