import { useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { AppErrorState } from '../../../shared/components/app-error-state';
import { NotFoundState } from '../../../shared/components/not-found-state';
import { useProducts, useTaxonomies } from '../hooks';
import { toCatalogApiPage } from '../queries';
import { ProductCard } from '../components/product-card';
import { ProductGridSkeleton } from '../components/product-grid-skeleton';
import { Breadcrumbs, buildTaxonomyTrail } from '../components/breadcrumbs';
import { CategoryNav } from '../components/category-nav';
import { SearchSort, type SearchSortValue } from '../components/search-sort';
import { Pagination } from '../components/pagination';

const PAGE_SIZE = 24;

/**
 * Category browse route (STOREUI12-060): taxonomy-filtered listing.
 *
 * @remarks
 * - **Scope:** catalog discovery.
 * - **Invariants:** this is the search-degradation fallback path — it must
 *   work without any search infrastructure. Sort/page state lives in the
 *   URL.
 */
export function CategoryPage({ taxonomyId, page }: { taxonomyId: string; page: number }) {
  const [params] = useSearchParams();
  const sort = (params.get('sort') as SearchSortValue) ?? 'relevance';
  const taxonomies = useTaxonomies();
  const products = useProducts({
    status: 'published',
    taxonomyId,
    page: toCatalogApiPage(page),
    limit: PAGE_SIZE,
  });

  const taxonomy = taxonomies.data?.taxonomies.find((t) => t.id === taxonomyId);

  const sorted = useMemo(() => {
    const list = products.data?.products;
    if (!list) return [];
    if (sort === 'name-asc') return [...list].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'name-desc') return [...list].sort((a, b) => b.name.localeCompare(a.name));
    return list;
  }, [products.data, sort]);

  if (products.isError) {
    return <AppErrorState error={products.error} onRetry={() => products.refetch()} />;
  }

  if (taxonomies.data && !taxonomy) {
    return <NotFoundState title="Category not found" />;
  }

  const trail = taxonomy ? buildTaxonomyTrail(taxonomies.data?.taxonomies ?? [], taxonomy.id) : [];
  const children = taxonomy
    ? (taxonomies.data?.taxonomies ?? []).filter((t) => t.parentId === taxonomy.id)
    : [];

  return (
    <div className="flex flex-col gap-6">
      {taxonomy && <Breadcrumbs trail={trail} current={taxonomy.label} />}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Category</p>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {taxonomy?.label ?? 'Browse'}
          </h1>
        </div>
        <SearchSort />
      </div>

      {children.length > 0 && <CategoryNav taxonomies={children} activeId={taxonomy?.id} />}

      {products.isPending ? (
        <ProductGridSkeleton />
      ) : sorted.length > 0 ? (
        <>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {products.data?.pagination?.total ?? sorted.length}{' '}
              {(products.data?.pagination?.total ?? sorted.length) === 1 ? 'part' : 'parts'} in this
              category
            </p>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {sorted.map((p) => (
                <ProductCard key={p.id} product={p} headingAs="h2" />
              ))}
            </div>
          </div>
          <Pagination
            pageSize={PAGE_SIZE}
            resultCount={sorted.length}
            totalPages={products.data?.pagination?.totalPages}
          />
        </>
      ) : (
        <p className="rounded-lg border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">
          No parts in this category yet.
        </p>
      )}
    </div>
  );
}
