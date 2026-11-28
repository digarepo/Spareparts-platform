export interface SearchVisibilityContextShape {
  scope: 'customer' | 'tenant' | 'platform';
  actorId: string;
  tenantId?: string;
}

export const SEARCH_TENANCY_STRATEGY = Object.freeze({
  mode: 'shared_index_strict_tenant_filter',
  customerVisibility: 'published_only',
  tenantVisibility: 'tenant_id_exact_match',
  platformVisibility: 'observational_cross_tenant_read_only',
});

export function visibilityFiltersForContext(
  context: SearchVisibilityContextShape,
): Array<Record<string, unknown>> {
  if (context.scope === 'customer') return [{ term: { status: 'published' } }];
  if (context.scope === 'tenant') {
    if (!context.tenantId) throw new Error('Tenant search context is missing tenantId');
    return [{ term: { tenant_id: context.tenantId } }];
  }
  if (context.scope === 'platform') return [];
  throw new Error('Unsupported search visibility context');
}
