import type { SearchIndexingDocument } from '../service/search-service.port';

export const SEARCH_PROJECTION_TRIGGERS = Object.freeze([
  'product_published',
  'product_unpublished',
  'catalog_updated',
  'taxonomy_changed',
  'governed_reindex',
] as const);
export type SearchProjectionTrigger = (typeof SEARCH_PROJECTION_TRIGGERS)[number];

export interface ProductProjectionFact {
  id: string;
  tenantId: string;
  slug: string;
  name: string;
  status: 'draft' | 'published' | 'inactive';
  description?: string | null;
  publishedAt?: Date | string | null;
  updatedAt: Date | string;
  taxonomy?: Array<{ taxonomyId: string; taxonomy?: { id: string; label: string } | null }>;
  variants?: Array<{
    sku: string;
    name: string;
    description?: string | null;
    attributes?: unknown;
  }>;
}

const FORBIDDEN_DOCUMENT_KEYS = new Set([
  'price',
  'pricing',
  'inventory',
  'inventoryquantity',
  'stockquantity',
  'quantityavailable',
  'payment',
  'escrow',
  'conversion',
  'revenue',
]);

export function planSearchProjection(input: {
  trigger: SearchProjectionTrigger;
  tenantId: string;
  productIds?: string[];
}) {
  if (!input.tenantId) throw new Error('Search projection requires explicit tenant context');
  if (!SEARCH_PROJECTION_TRIGGERS.includes(input.trigger)) {
    throw new Error(`Unsupported search projection trigger: ${input.trigger}`);
  }
  return Object.freeze({
    jobName: 'search-product-projection',
    trigger: input.trigger,
    tenantId: input.tenantId,
    productIds: Object.freeze([...(input.productIds ?? [])].sort()),
    idempotencyKey: `search-projection:${input.trigger}:${input.tenantId}:${[...(input.productIds ?? [])].sort().join(',')}`,
  });
}

export function buildProductSearchDocument(
  product: ProductProjectionFact,
  indexedAt = new Date(),
): SearchIndexingDocument {
  const attributeText: string[] = [];
  const attributes: Record<string, string[]> = {};
  for (const variant of product.variants ?? []) {
    collectAttributeText(variant.attributes, attributeText, attributes);
  }
  const document: SearchIndexingDocument = {
    entityType: 'product',
    productId: product.id,
    tenantId: product.tenantId,
    slug: product.slug,
    name: product.name,
    status: product.status,
    description: product.description ?? null,
    categoryIds: (product.taxonomy ?? [])
      .map((entry) => entry.taxonomy?.id ?? entry.taxonomyId)
      .filter(Boolean),
    categoryLabels: (product.taxonomy ?? [])
      .map((entry) => entry.taxonomy?.label)
      .filter((label): label is string => typeof label === 'string'),
    variantSkus: (product.variants ?? []).map((variant) => variant.sku),
    variantNames: (product.variants ?? []).map((variant) => variant.name),
    attributeText,
    attributes,
    publishedAt: product.publishedAt ? new Date(product.publishedAt).toISOString() : null,
    updatedAt: new Date(product.updatedAt).toISOString(),
    indexedAt: indexedAt.toISOString(),
  };
  assertSafeSearchDocument(document);
  return Object.freeze(document);
}

export function assertSafeSearchDocument(document: SearchIndexingDocument): void {
  const visit = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const normalized = key.replace(/[_-]/g, '').toLowerCase();
      if (FORBIDDEN_DOCUMENT_KEYS.has(normalized)) {
        throw new Error(`Forbidden non-indexable field in search document: ${path}${key}`);
      }
      visit(child, `${path}${key}.`);
    }
  };
  visit(document, '');
}

function collectAttributeText(
  input: unknown,
  output: string[],
  attributes?: Record<string, string[]>,
  attributeKey?: string,
): void {
  if (input == null) return;
  if (typeof input === 'string' || typeof input === 'number' || typeof input === 'boolean') {
    const value = String(input).trim();
    if (value) {
      output.push(value.slice(0, 200));
      if (attributeKey && attributes) {
        attributes[attributeKey] = [
          ...new Set([...(attributes[attributeKey] ?? []), value.slice(0, 200)]),
        ];
      }
    }
    return;
  }
  if (Array.isArray(input)) {
    input.forEach((item) => collectAttributeText(item, output, attributes, attributeKey));
    return;
  }
  if (typeof input === 'object') {
    for (const [key, value] of Object.entries(input)) {
      const normalized = key.replace(/[_-]/g, '').toLowerCase();
      if (FORBIDDEN_DOCUMENT_KEYS.has(normalized)) {
        throw new Error(`Forbidden non-indexable attribute: ${key}`);
      }
      if (!/^[a-z0-9_]+$/.test(key)) {
        throw new Error(`Unsafe search attribute key: ${key}`);
      }
      collectAttributeText(value, output, attributes, key);
    }
  }
}
