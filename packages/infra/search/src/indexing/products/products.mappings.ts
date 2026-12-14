import { PRODUCT_INDEX_ANALYZERS } from './products.analyzers';

export const PRODUCT_INDEX_MAPPING_VERSION = 'product-search-v2';

export const PRODUCT_INDEX_DEFINITION = Object.freeze({
  settings: {
    number_of_shards: 1,
    number_of_replicas: 0,
    ...PRODUCT_INDEX_ANALYZERS,
  },
  mappings: {
    dynamic: false,
    properties: {
      entity_type: { type: 'keyword' },
      product_id: { type: 'keyword' },
      tenant_id: { type: 'keyword' },
      status: { type: 'keyword' },
      slug: { type: 'keyword' },
      name: {
        type: 'text',
        analyzer: 'catalog_text',
        fields: { keyword: { type: 'keyword', ignore_above: 256 } },
      },
      description: { type: 'text', analyzer: 'catalog_text' },
      category_ids: { type: 'keyword' },
      category_labels: { type: 'text', analyzer: 'catalog_text' },
      variant_skus: {
        type: 'text',
        analyzer: 'catalog_text',
        fields: { keyword: { type: 'keyword', ignore_above: 256 } },
      },
      variant_names: { type: 'text', analyzer: 'catalog_text' },
      attribute_text: { type: 'text', analyzer: 'catalog_text' },
      attributes: { type: 'flattened' },
      // Domain AO declared fitment projection. Keys expand covered years as
      // vehicleId:year; exclusion fields keep exclusion-wins filtering a
      // pure keyword operation. Fitment data is declared compatibility
      // information, never pricing or inventory.
      fitment_fit_vehicle_ids: { type: 'keyword' },
      fitment_fit_keys: { type: 'keyword' },
      fitment_excluded_vehicle_ids: { type: 'keyword' },
      fitment_excluded_keys: { type: 'keyword' },
      fitment_excluded_full_vehicle_ids: { type: 'keyword' },
      published_at: { type: 'date' },
      updated_at: { type: 'date' },
      indexed_at: { type: 'date' },
    },
  },
});

export function stableMappingHashInput(): string {
  return canonicalize({
    version: PRODUCT_INDEX_MAPPING_VERSION,
    definition: PRODUCT_INDEX_DEFINITION,
  });
}

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (key) => `${JSON.stringify(key)}:${canonicalize((value as Record<string, unknown>)[key])}`,
      )
      .join(',')}}`;
  }
  return JSON.stringify(value);
}
