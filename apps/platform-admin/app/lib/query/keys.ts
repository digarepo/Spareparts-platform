export function stableQueryKeyPart(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => stableQueryKeyPart(item));
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([, entryValue]) => entryValue !== undefined && entryValue !== null && entryValue !== '',
      )
      .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0))
      .map(([key, entryValue]) => [key, stableQueryKeyPart(entryValue)]),
  );
}

type QueryFilters = Record<string, unknown>;

function stableFilters(filters: QueryFilters = {}): unknown {
  return stableQueryKeyPart(filters);
}

export const adminQueryKeys = {
  all: ['platform-admin'] as const,
  authSession: () => [...adminQueryKeys.all, 'auth', 'session'] as const,
  dashboard: () => [...adminQueryKeys.all, 'dashboard'] as const,
  tenants: (filters: QueryFilters = {}) =>
    [...adminQueryKeys.all, 'tenants', 'list', stableFilters(filters)] as const,
  tenant: (tenantId: string) => [...adminQueryKeys.all, 'tenants', 'detail', tenantId] as const,
  staff: (filters: QueryFilters = {}) =>
    [...adminQueryKeys.all, 'staff', 'list', stableFilters(filters)] as const,
  staffMember: (staffId: string) => [...adminQueryKeys.all, 'staff', 'detail', staffId] as const,
  staffAccessEvents: (staffId: string, filters: QueryFilters = {}) =>
    [...adminQueryKeys.all, 'staff', 'access-events', staffId, stableFilters(filters)] as const,
  roles: () => [...adminQueryKeys.all, 'staff', 'roles'] as const,
  policies: (filters: QueryFilters = {}) =>
    [...adminQueryKeys.all, 'policies', 'list', stableFilters(filters)] as const,
  policy: (policyId: string) => [...adminQueryKeys.all, 'policies', 'detail', policyId] as const,
  policyHistory: (policyId: string) =>
    [...adminQueryKeys.all, 'policies', 'history', policyId] as const,
  policyDiff: (policyId: string, from: string, to: string) =>
    [...adminQueryKeys.all, 'policies', 'diff', policyId, from, to] as const,
  searchGovernance: () => [...adminQueryKeys.all, 'search-governance'] as const,
  payments: (filters: QueryFilters = {}) =>
    [...adminQueryKeys.all, 'payments', 'list', stableFilters(filters)] as const,
  payment: (paymentId: string) => [...adminQueryKeys.all, 'payments', 'detail', paymentId] as const,
  auditEvents: (filters: QueryFilters = {}) =>
    [...adminQueryKeys.all, 'audit', 'events', stableFilters(filters)] as const,
  auditEvent: (eventId: string) => [...adminQueryKeys.all, 'audit', 'event', eventId] as const,
  systemHealth: () => [...adminQueryKeys.all, 'system-health'] as const,
  fitmentVehicles: (filters: QueryFilters = {}) =>
    [...adminQueryKeys.all, 'fitment', 'vehicles', stableFilters(filters)] as const,
  catalogReference: () => [...adminQueryKeys.all, 'catalog-reference'] as const,
};
