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

/**
 * Unambiguous commercial terms forbidden as whole tokens inside compound
 * keys, mirroring the domain projection boundary so a regression there is
 * still caught here. Security terms (credential, secret, password) stay
 * exact-only: they guard platform-internal shapes, and token matching them
 * would risk availability false positives on legitimate merchant attribute
 * keys reaching the structured attributes map.
 */
const FORBIDDEN_INDEX_KEY_TOKENS = new Set([
  'price',
  'pricing',
  'inventory',
  'stock',
  'payment',
  'escrow',
  'revenue',
]);

function isForbiddenIndexKey(key: string): boolean {
  const normalized = key.replace(/[_\-\s]/g, '').toLowerCase();
  if (FORBIDDEN_INDEX_KEYS.has(normalized)) return true;
  return key
    .split(/[_\-\s]+|(?<=[a-z0-9])(?=[A-Z])/)
    .map((token) => token.toLowerCase())
    .filter(Boolean)
    .some((token) => FORBIDDEN_INDEX_KEY_TOKENS.has(token));
}

export function assertIndexDocumentWithinBoundaries(document: unknown): void {
  const visit = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (isForbiddenIndexKey(key)) {
        throw new Error(`Forbidden non-indexable data: ${path}${key}`);
      }
      visit(child, `${path}${key}.`);
    }
  };
  visit(document, '');
}
