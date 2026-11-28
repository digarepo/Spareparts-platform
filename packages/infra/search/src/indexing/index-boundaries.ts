export const INDEXABLE_ENTITY_TYPES = Object.freeze(['product'] as const);
export type IndexableEntityType = (typeof INDEXABLE_ENTITY_TYPES)[number];

const FORBIDDEN_INDEX_KEYS = new Set([
  'payment',
  'paymentattempt',
  'escrow',
  'credential',
  'secret',
  'password',
  'inventoryquantity',
  'stockquantity',
  'allocationstate',
  'price',
  'pricing',
  'conversionmetric',
  'platformrevenue',
]);

export function assertIndexableEntityType(input: string): asserts input is IndexableEntityType {
  if (!(INDEXABLE_ENTITY_TYPES as readonly string[]).includes(input)) {
    throw new Error(`Entity type is not approved for indexing: ${input}`);
  }
}

export function assertIndexDocumentWithinBoundaries(document: unknown): void {
  const visit = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const normalized = key.replace(/[_-]/g, '').toLowerCase();
      if (FORBIDDEN_INDEX_KEYS.has(normalized)) {
        throw new Error(`Forbidden non-indexable data: ${path}${key}`);
      }
      visit(child, `${path}${key}.`);
    }
  };
  visit(document, '');
}
