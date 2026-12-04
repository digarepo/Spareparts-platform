import { useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { DegradedBanner } from '../../../shared/components/degraded-banner';
import { AppErrorState } from '../../../shared/components/app-error-state';
import { useProducts, useTaxonomies } from '../hooks';
import { toCatalogApiPage } from '../queries';
import { ProductCard } from '../components/product-card';
import { ProductGridSkeleton } from '../components/product-grid-skeleton';
import { CategoryNav } from '../components/category-nav';
import { SearchFilters } from '../components/search-filters';
import { SearchSort, type SearchSortValue } from '../components/search-sort';
import { Pagination } from '../components/pagination';

const PAGE_SIZE = 24;

/**
 * Search results route (STOREUI12-050, degradation per STOREUI12-009/204,
 * related items per STOREUI12-051).
 *
 * @remarks
 * - **Scope:** catalog discovery.
 * - **Invariants:** search is non-authoritative — it falls back to the
 *   catalog `search` filter until Phase 9 ships, and failure degrades to
 *   category browsing without ever blocking cart/checkout. Filter/sort/
 *   page state lives in the URL.
 */
export function SearchPage({ query }: { query: string }) {
  const [params] = useSearchParams();
  const category = params.get('category') ?? undefined;
  const sort = (params.get('sort') as SearchSortValue) ?? 'relevance';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const products = useProducts({
    status: 'published',
    search: query || undefined,
    taxonomyId: category,
    page: toCatalogApiPage(page),
    limit: PAGE_SIZE,
  });
  const taxonomies = useTaxonomies();

  const sorted = useMemo(() => {
    const list = products.data?.products;
    if (!list) return [];
    if (sort === 'name-asc') return [...list].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'name-desc') return [...list].sort((a, b) => b.name.localeCompare(a.name));
    return list;
  }, [products.data, sort]);

  if (products.isError) {
    return (
      <div className="flex flex-col gap-6">
        <DegradedBanner message="Search is unavailable. You can still browse by category." />
        {taxonomies.data && <CategoryNav taxonomies={taxonomies.data.taxonomies} />}
        <AppErrorState
          error={products.error}
          title="Search failed"
          onRetry={() => products.refetch()}
        />
      </div>
    );
  }

  const results = sorted;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {query ? `Results for “${query}”` : 'Browse parts'}
        </h1>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {taxonomies.data && <SearchFilters taxonomies={taxonomies.data.taxonomies} />}
          <SearchSort />
        </div>
      </div>

      {products.isPending ? (
        <ProductGridSkeleton />
      ) : results.length > 0 ? (
        <>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {products.data?.pagination?.total ?? results.length}{' '}
              {(products.data?.pagination?.total ?? results.length) === 1 ? 'result' : 'results'}
              {query ? ` for “${query}”` : ''}
            </p>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {results.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          </div>
          <Pagination
            pageSize={PAGE_SIZE}
            resultCount={results.length}
            totalPages={products.data?.pagination?.totalPages}
          />
        </>
      ) : (
        <EmptySearchState query={query} taxonomies={taxonomies.data?.taxonomies ?? []} />
      )}
    </div>
  );
}

/** Empty-state with related alternatives (STOREUI12-051). */
function EmptySearchState({
  query,
  taxonomies,
}: {
  query: string;
  taxonomies: { id: string; label: string }[];
}) {
  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-lg border border-dashed border-border px-6 py-10 text-center">
        <p className="text-sm text-muted-foreground">
          Nothing matched “{query}”. Try a different term or browse by category below.
        </p>
      </div>
      {taxonomies.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Browse categories
          </p>
          <CategoryNav taxonomies={taxonomies as Parameters<typeof CategoryNav>[0]['taxonomies']} />
        </div>
      )}
    </div>
  );
}
