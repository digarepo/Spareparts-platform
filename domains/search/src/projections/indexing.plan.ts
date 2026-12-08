import type { SearchIndexingDocument } from '../service/search-service.port';

export const SEARCH_PROJECTION_TRIGGERS = Object.freeze([
  'product_published',
  'product_unpublished',
  'product_deleted',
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
  /**
   * Declared fitment edges with the vehicle span embedded for coverage
   * computation (Domain AO). Edges are explicit assertions by accountable
   * actors; the projection never infers compatibility.
   */
  fitment?: Array<{
    vehicleId: string;
    kind: 'fit' | 'exclusion';
    yearStart: number | null;
    yearEnd: number | null;
    vehicle: { yearStart: number; yearEnd: number };
  }>;
}

const FORBIDDEN_DOCUMENT_KEYS = new Set([
  'price',
  'pricing',
  'inventory',
  'inventoryquantity',
  'stock',
  'stockquantity',
  'quantityavailable',
  'payment',
  'escrow',
  'conversion',
  'revenue',
]);

/**
 * Unambiguous commercial terms forbidden as whole tokens inside compound
 * keys. Exact-match enumeration alone cannot catch `unit_price` or
 * `paymentTerms`, yet substring matching would exclude legitimate part
 * attributes. Token matching is the middle boundary: `unit_price` yields
 * the token `price` and is excluded, while `conversion_kit` survives
 * because `conversion` — a genuine part attribute in this domain — is
 * deliberately absent here and enforced only as an exact key. `quantity`
 * is likewise excluded from tokens because `quantity_per_pack` is a
 * legitimate part attribute; its inventory compounds stay exact-matched.
 * The filter remains heuristic defense-in-depth over freeform merchant
 * input, not a proof; the structural boundary is that commercial truth
 * never enters the projection from authoritative fields.
 */
const FORBIDDEN_KEY_TOKENS = new Set([
  'price',
  'pricing',
  'inventory',
  'stock',
  'payment',
  'escrow',
  'revenue',
]);

function keyTokens(key: string): string[] {
  return key
    .split(/[_\-\s]+|(?<=[a-z0-9])(?=[A-Z])/)
    .map((token) => token.toLowerCase())
    .filter(Boolean);
}

export function isForbiddenIndexableKey(key: string): boolean {
  const normalized = key.replace(/[_\-\s]/g, '').toLowerCase();
  if (FORBIDDEN_DOCUMENT_KEYS.has(normalized)) return true;
  return keyTokens(key).some((token) => FORBIDDEN_KEY_TOKENS.has(token));
}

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

/**
 * Open-ended vehicle spans use the year-2100 sentinel. Discovery expansion
 * caps them at a bounded horizon past the current year: a buyer cannot
 * evaluate a model year that does not exist yet, and expanding to 2100
 * would inflate every document. Years beyond the horizon match after
 * future reindexes; the PDP evaluation stays exact regardless because it
 * reads the authoritative edge rows directly.
 */
const OPEN_ENDED_SENTINEL_YEAR = 2100;
const EXPANSION_HORIZON_OFFSET_YEARS = 2;
/** Hard bound on expanded keys per vehicle so pathological spans cannot bloat documents. */
const MAX_EXPANDED_YEARS_PER_VEHICLE = 60;

function expansionHorizon(indexedAt: Date): number {
  return indexedAt.getUTCFullYear() + EXPANSION_HORIZON_OFFSET_YEARS;
}

function vehicleSpanEnd(vehicleEnd: number, horizon: number): number {
  return vehicleEnd >= OPEN_ENDED_SENTINEL_YEAR ? horizon : Math.min(vehicleEnd, horizon);
}

/**
 * Expands the years one edge covers within its vehicle span. The edge range
 * never broadens beyond the vehicle definition; null bounds mean the full
 * span. Returns an empty list when the edge and vehicle spans do not
 * overlap, which is a data defect the declaration layer already rejects.
 */
export function expandEdgeYearKeys(
  edge: {
    vehicleId: string;
    yearStart: number | null;
    yearEnd: number | null;
    vehicle: { yearStart: number; yearEnd: number };
  },
  horizon: number,
): string[] {
  const spanEnd = vehicleSpanEnd(edge.vehicle.yearEnd, horizon);
  const start = Math.max(edge.yearStart ?? edge.vehicle.yearStart, edge.vehicle.yearStart);
  const end = Math.min(edge.yearEnd ?? spanEnd, spanEnd);
  if (start > end) return [];
  const keys: string[] = [];
  for (let year = start; year <= end && keys.length < MAX_EXPANDED_YEARS_PER_VEHICLE; year += 1) {
    keys.push(`${edge.vehicleId}:${year}`);
  }
  return keys;
}

/**
 * Computes whether exclusion edges cover every expandable year of the
 * vehicle span. Only full coverage justifies hiding a product from a buyer
 * who has not specified a model year.
 */
function isFullSpanExclusion(
  edges: Array<{
    vehicleId: string;
    kind: 'fit' | 'exclusion';
    yearStart: number | null;
    yearEnd: number | null;
    vehicle: { yearStart: number; yearEnd: number };
  }>,
  vehicleId: string,
  horizon: number,
): boolean {
  const vehicleEdges = edges.filter((edge) => edge.vehicleId === vehicleId);
  const vehicle = vehicleEdges[0]?.vehicle;
  if (!vehicle) return false;
  const spanEnd = vehicleSpanEnd(vehicle.yearEnd, horizon);
  const fullSpan: string[] = [];
  for (
    let year = vehicle.yearStart;
    year <= spanEnd && fullSpan.length < MAX_EXPANDED_YEARS_PER_VEHICLE + 1;
    year += 1
  ) {
    fullSpan.push(`${vehicleId}:${year}`);
  }
  const covered = new Set<string>();
  for (const edge of vehicleEdges.filter((entry) => entry.kind === 'exclusion')) {
    for (const key of expandEdgeYearKeys(edge, horizon)) covered.add(key);
  }
  return fullSpan.length > 0 && fullSpan.every((key) => covered.has(key));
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
    ...projectFitment(product.fitment ?? [], indexedAt),
  };
  assertSafeSearchDocument(document);
  return Object.freeze(document);
}

/**
 * Projects declared fitment edges into filterable keyword fields. Exclusion
 * semantics are computed at projection time so discovery filtering stays a
 * pure keyword match: exclusions win over overlapping positive edges, and
 * only full-span exclusions hide products from buyers who have not chosen
 * a model year.
 */
function projectFitment(
  edges: NonNullable<ProductProjectionFact['fitment']>,
  indexedAt: Date,
): Pick<
  SearchIndexingDocument,
  | 'fitmentFitVehicleIds'
  | 'fitmentFitKeys'
  | 'fitmentExcludedVehicleIds'
  | 'fitmentExcludedKeys'
  | 'fitmentExcludedFullVehicleIds'
> {
  const horizon = expansionHorizon(indexedAt);
  const fitVehicleIds = new Set<string>();
  const fitKeys = new Set<string>();
  const excludedVehicleIds = new Set<string>();
  const excludedKeys = new Set<string>();
  for (const edge of edges) {
    const keys = expandEdgeYearKeys(edge, horizon);
    if (edge.kind === 'fit') {
      if (keys.length > 0) fitVehicleIds.add(edge.vehicleId);
      for (const key of keys) fitKeys.add(key);
    } else {
      if (keys.length > 0) excludedVehicleIds.add(edge.vehicleId);
      for (const key of keys) excludedKeys.add(key);
    }
  }
  // Exclusions win over overlapping positive assertions (Domain AO): a year
  // covered by both never evaluates as a fit inside discovery either.
  for (const key of excludedKeys) fitKeys.delete(key);
  const excludedFullVehicleIds = [...excludedVehicleIds].filter((vehicleId) =>
    isFullSpanExclusion(edges, vehicleId, horizon),
  );
  return {
    fitmentFitVehicleIds: [...fitVehicleIds].sort(),
    fitmentFitKeys: [...fitKeys].sort(),
    fitmentExcludedVehicleIds: [...excludedVehicleIds].sort(),
    fitmentExcludedKeys: [...excludedKeys].sort(),
    fitmentExcludedFullVehicleIds: excludedFullVehicleIds.sort(),
  };
}

export function assertSafeSearchDocument(document: SearchIndexingDocument): void {
  const visit = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (isForbiddenIndexableKey(key)) {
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
      if (isForbiddenIndexableKey(key)) {
        // Financial, inventory, and commercial-outcome data must never be
        // indexed (Domain T section 9). Source attributes may legitimately
        // carry such keys — the platform's own interim pricing reads
        // attributes.price, and the public catalog already exposes them —
        // so the boundary is enforced by excluding both the key and its
        // values from indexable content rather than by rejecting the whole
        // document. assertSafeSearchDocument remains as the fail-closed
        // backstop proving nothing forbidden reaches the document.
        continue;
      }
      if (!/^[a-z0-9_]+$/.test(key)) {
        // Structurally unsafe keys cannot become filterable index fields
        // (the query contract only supports lowercase keys), but nothing
        // about an unusual key makes its values unsafe as discovery text.
        // Collect values into free-text attribute content with no
        // structured key rather than rejecting the whole document: one
        // merchant's unconventional key must never take down platform-wide
        // indexing.
        collectAttributeText(value, output, undefined, undefined);
        continue;
      }
      collectAttributeText(value, output, attributes, key);
    }
  }
}
