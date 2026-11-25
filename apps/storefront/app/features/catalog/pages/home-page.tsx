import { AppErrorState } from '../../../shared/components/app-error-state';
import { DegradedBanner } from '../../../shared/components/degraded-banner';
import { useProducts, useTaxonomies } from '../hooks';
import { ProductCard } from '../components/product-card';
import { CategoryNav } from '../components/category-nav';

/**
 * Home route (STOREUI12-040): featured products + category entry.
 *
 * @remarks
 * - **Scope:** storefront landing surface.
 * - **Invariants:** works unauthenticated; category nav is the guaranteed
 *   fallback when search is degraded; products render only validated
 *   published data.
 */
export function HomePage() {
  const products = useProducts({ status: 'published', limit: 24 });
  const taxonomies = useTaxonomies();

  if (products.isError) {
    return (
      <AppErrorState
        error={products.error}
        onRetry={() => products.refetch()}
      />
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="rounded-lg bg-accent/50 px-6 py-10">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Find the right part
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Genuine and aftermarket automotive parts from verified sellers.
        </p>
      </section>

      {taxonomies.isError && (
        <DegradedBanner message="Categories are unavailable — browse all products below." />
      )}

      {taxonomies.data && taxonomies.data.taxonomies.length > 0 && (
        <CategoryNav taxonomies={taxonomies.data.taxonomies} />
      )}

      <section aria-label="Products">
        <h2 className="mb-4 text-lg font-semibold text-foreground">
          Available parts
        </h2>
        {products.isPending ? (
          <ProductGridSkeleton />
        ) : products.data && products.data.products.length > 0 ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {products.data.products.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">
            No parts listed yet — check back soon.
          </p>
        )}
      </section>
    </div>
  );
}

function ProductGridSkeleton() {
  return (
    <div
      className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
      aria-label="Loading products"
    >
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="animate-pulse rounded-lg border border-border">
          <div className="aspect-square rounded-t-lg bg-muted" />
          <div className="space-y-2 p-4">
            <div className="h-3 w-3/4 rounded bg-muted" />
            <div className="h-3 w-1/3 rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}
