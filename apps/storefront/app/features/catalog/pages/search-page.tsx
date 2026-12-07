import { useSearchParams } from 'react-router';

import { DegradedBanner } from '../../../shared/components/degraded-banner';
import { AppErrorState } from '../../../shared/components/app-error-state';
import { useSearchResults, useTaxonomies } from '../hooks';
import type { SearchSortParam } from '../search-queries';
import { ProductCard } from '../components/product-card';
import { ProductGridSkeleton } from '../components/product-grid-skeleton';
import { CategoryNav } from '../components/category-nav';
import { SearchFilters } from '../components/search-filters';
import { SearchSort } from '../components/search-sort';
import { Pagination } from '../components/pagination';
import { RelatedItemsSection } from '../components/related-items';
import { FitmentFilter, readFitmentFilterActive } from '../components/fitment-filter';
import { useVehicleSelection } from '../../fitment/fitment-api';

const PAGE_SIZE = 24;

/**
 * Search results route (STOREUI12-050, degradation per STOREUI12-009/204,
 * related items per STOREUI12-051).
 *
 * @remarks
 * - **Scope:** catalog discovery.
 * - **Invariants:** search is non-authoritative discovery backed by
 *   Elasticsearch (Domain T). Ordering and filtering happen server-side
 *   across the whole result set; display data is hydrated from the
 *   authoritative catalog. Failure degrades to category browsing without
 *   ever blocking cart/checkout. Filter/sort/page state lives in the URL.
 */
export function SearchPage({ query }: { query: string }) {
  const [params] = useSearchParams();
  const category = params.get('category') ?? undefined;
  const sort = (params.get('sort') as SearchSortParam) ?? 'relevance';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const { selection, hydrated } = useVehicleSelection();
  const fitmentActive = hydrated && selection !== null && readFitmentFilterActive(params);
  const results = useSearchResults({
    query,
    categoryId: category,
    sort,
    page,
    limit: PAGE_SIZE,
    fitVehicleId: fitmentActive ? selection?.vehicleId : undefined,
    fitYear: fitmentActive ? selection?.year : undefined,
  });
  const taxonomies = useTaxonomies();

  if (results.isError) {
    return (
      <div className="flex flex-col gap-6">
        <DegradedBanner message="Search is unavailable. You can still browse by category." />
        {taxonomies.data && <CategoryNav taxonomies={taxonomies.data.taxonomies} />}
        <AppErrorState
          error={results.error}
          title="Search failed"
          onRetry={() => results.refetch()}
        />
      </div>
    );
  }

  const envelope = results.data?.envelope;
  const products = results.data?.products ?? [];
  const total = envelope?.pagination.total ?? products.length;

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
        <FitmentFilter />
      </div>

      {envelope && envelope.warnings.length > 0 && (
        <p className="text-xs text-muted-foreground" role="status">
          {envelope.warnings.join(' ')}
        </p>
      )}

      {results.isPending ? (
        <ProductGridSkeleton />
      ) : products.length > 0 ? (
        <>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {total} {total === 1 ? 'result' : 'results'}
              {query ? ` for “${query}”` : ''}
            </p>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {products.map((p) => (
                <ProductCard key={p.id} product={p} headingAs="h2" />
              ))}
            </div>
          </div>
          <Pagination
            pageSize={PAGE_SIZE}
            resultCount={products.length}
            totalPages={envelope?.pagination.totalPages}
          />
        </>
      ) : (
        <EmptySearchState
          query={query}
          taxonomies={taxonomies.data?.taxonomies ?? []}
          categoryId={category}
        />
      )}
    </div>
  );
}

/** Empty-state with related alternatives (STOREUI12-051). */
function EmptySearchState({
  query,
  taxonomies,
  categoryId,
}: {
  query: string;
  taxonomies: { id: string; label: string }[];
  categoryId?: string;
}) {
  const activeCategory = categoryId
    ? taxonomies.find((taxonomy) => taxonomy.id === categoryId)
    : undefined;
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
      <RelatedItemsSection
        taxonomyId={activeCategory?.id}
        heading={activeCategory ? `More in ${activeCategory.label}` : 'Recently added parts'}
      />
    </div>
  );
}
