import { useProducts } from '../hooks';
import { ProductCard } from './product-card';

/**
 * Taxonomy-sibling related items (STOREUI12-051, Tier 1 relatedness).
 *
 * @remarks
 * - **Authority:** reads come from the authoritative catalog, never from
 *   search — the module must keep rendering when search is degraded
 *   (STOREUI12-204), and sibling classification is explicit catalog data,
 *   not inferred relationships (Domain U).
 * - **Invariants:** products are visibility-filtered published catalog
 *   reads, so nothing here implies availability beyond what the catalog
 *   itself exposes. The module is additive discovery: it renders nothing
 *   while loading, when empty, or when the catalog read fails, because the
 *   host page owns the primary error states.
 */
export function RelatedItemsSection({
  taxonomyId,
  excludeProductId,
  heading,
  limit = 5,
}: {
  /** Category anchor; absent means newest published parts across the marketplace. */
  taxonomyId?: string;
  excludeProductId?: string;
  heading: string;
  limit?: number;
}) {
  const products = useProducts({
    status: 'published',
    taxonomyId,
    page: 0,
    limit: limit + (excludeProductId ? 1 : 0),
  });

  const items = (products.data?.products ?? [])
    .filter((product) => product.id !== excludeProductId)
    .slice(0, limit);

  if (items.length === 0) return null;

  return (
    <section aria-label={heading} className="flex flex-col gap-3">
      <h2 className="text-base font-semibold tracking-tight text-foreground">{heading}</h2>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {items.map((product) => (
          <ProductCard key={product.id} product={product} />
        ))}
      </div>
    </section>
  );
}
