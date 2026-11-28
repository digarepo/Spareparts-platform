import {
  SearchVisibilityContextSchema,
  type SearchVisibilityContext,
} from '@spareparts/contracts/search';

export class SearchVisibilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchVisibilityError';
  }
}

export interface EvaluatedSearchVisibility {
  context: SearchVisibilityContext;
  requiredTenantId?: string;
  customerPublishedOnly: boolean;
  platformObservational: boolean;
}

export function evaluateSearchVisibility(input: unknown): EvaluatedSearchVisibility {
  const parsed = SearchVisibilityContextSchema.safeParse(input);
  if (!parsed.success) {
    throw new SearchVisibilityError('Search visibility context is missing or invalid');
  }
  const context = parsed.data;
  if (context.scope === 'tenant' && !context.tenantId) {
    throw new SearchVisibilityError('Tenant search requires explicit tenant context');
  }
  return Object.freeze({
    context,
    requiredTenantId: context.scope === 'tenant' ? context.tenantId : undefined,
    customerPublishedOnly: context.scope === 'customer',
    platformObservational: context.scope === 'platform',
  });
}

export interface SearchDocumentVisibilityFact {
  tenantId?: unknown;
  status?: unknown;
}

export function assertSearchResultVisible(
  document: SearchDocumentVisibilityFact,
  visibility: EvaluatedSearchVisibility,
): void {
  if (visibility.context.scope === 'customer') {
    if (document.status !== 'published') {
      throw new SearchVisibilityError('Customer search result is not publicly visible');
    }
    return;
  }
  if (visibility.context.scope === 'tenant') {
    if (!document.tenantId || document.tenantId !== visibility.requiredTenantId) {
      throw new SearchVisibilityError('Tenant search result crosses tenant visibility');
    }
    return;
  }
  if (visibility.context.scope !== 'platform') {
    throw new SearchVisibilityError('Unsupported search visibility scope');
  }
}
