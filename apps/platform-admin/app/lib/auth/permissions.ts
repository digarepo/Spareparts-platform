export const ADMIN_RESOURCES = [
  'dashboard',
  'tenants',
  'staff',
  'roles',
  'policies',
  'search-governance',
  'payments',
  'audit',
  'system-health',
  'profile',
  'support-tools',
  'fitment-reference',
  'catalog-reference',
] as const;

export type AdminResource = (typeof ADMIN_RESOURCES)[number];
export type AdminAction = 'view' | 'act';

export function permissionCodeFor(action: AdminAction, resource: AdminResource): string {
  return `${action}:${resource}`;
}

export function createPermissionSet(permissions: readonly string[]): ReadonlySet<string> {
  return new Set(permissions.filter((permission) => permission.trim().length > 0));
}

export function can(
  permissions: readonly string[] | ReadonlySet<string> | undefined,
  action: AdminAction,
  resource: AdminResource,
): boolean {
  if (!permissions) return false;
  if (typeof (permissions as ReadonlySet<string>).has === 'function') {
    return (permissions as ReadonlySet<string>).has(permissionCodeFor(action, resource));
  }
  return createPermissionSet(permissions as readonly string[]).has(
    permissionCodeFor(action, resource),
  );
}

export function isAdminResource(value: string): value is AdminResource {
  return (ADMIN_RESOURCES as readonly string[]).includes(value);
}
