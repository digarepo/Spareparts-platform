import { Link } from 'react-router';
import { ArrowRight, ClipboardCheck, PackageCheck, ShieldCheck } from 'lucide-react';
import { Button } from '@spareparts/ui/components/ui/button';

import { AppErrorState } from '../../../shared/components/app-error-state';
import { DegradedBanner } from '../../../shared/components/degraded-banner';
import { ROUTES } from '../../../shell/nav';
import { useProducts, useTaxonomies } from '../hooks';
import { ProductCard } from '../components/product-card';
import { ProductGridSkeleton } from '../components/product-grid-skeleton';
import { CategoryNav } from '../components/category-nav';

const TRUST_POINTS = [
  {
    icon: ShieldCheck,
    title: 'Verified sellers',
    body: 'Sellers complete platform onboarding before their parts can be published.',
  },
  {
    icon: ClipboardCheck,
    title: 'Confirmed before checkout',
    body: 'Price and availability are checked again before you place an order.',
  },
  {
    icon: PackageCheck,
    title: 'Clear seller grouping',
    body: 'Marketplace orders stay organized by seller so fulfillment is easy to follow.',
  },
] as const;

/** Storefront landing page with category fallback, trust context, and available products. */
export function HomePage() {
  const products = useProducts({ status: 'published', limit: 24 });
  const taxonomies = useTaxonomies();

  if (products.isError) {
    return <AppErrorState error={products.error} onRetry={() => products.refetch()} />;
  }

  return (
    <div className="flex flex-col gap-10">
      <section className="overflow-hidden rounded-2xl border border-border bg-surface-elevated shadow-sm">
        <div className="grid gap-8 px-5 py-6 sm:px-8 sm:py-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(20rem,0.9fr)] lg:items-center lg:px-10">
          <div className="space-y-5">
            <div className="space-y-3">
              <p className="text-sm font-medium text-brand-accent-strong">
                Ethiopian parts marketplace
              </p>
              <h1 className="max-w-xl text-2xl font-semibold tracking-tight text-foreground sm:text-4xl">
                Find the right part with clear prices and explicit confirmation.
              </h1>
              <p className="max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
                Browse genuine and aftermarket automotive parts from verified sellers. Review your
                cart carefully before placing an order.
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button asChild size="lg" className="min-h-11 text-sm sm:min-h-10">
                <Link to={ROUTES.search}>
                  Browse all parts
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
              </Button>
              {taxonomies.data?.taxonomies[0] && (
                <Button
                  asChild
                  variant="outline"
                  size="lg"
                  className="min-h-11 text-sm sm:min-h-10"
                >
                  <Link to={ROUTES.category(taxonomies.data.taxonomies[0].id)}>
                    Browse categories
                  </Link>
                </Button>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
            {TRUST_POINTS.map((point) => {
              const Icon = point.icon;
              return (
                <div
                  key={point.title}
                  className="flex items-start gap-3 rounded-xl border border-border/70 bg-card p-3 sm:p-4"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-accent/10 text-brand-accent-strong">
                    <Icon className="size-4" aria-hidden />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">{point.title}</h2>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{point.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {taxonomies.isError && (
        <DegradedBanner message="Categories are unavailable. Browse all products below." />
      )}

      {taxonomies.data && taxonomies.data.taxonomies.length > 0 && (
        <section aria-labelledby="category-heading" className="space-y-3">
          <div>
            <h2 id="category-heading" className="text-lg font-semibold text-foreground">
              Browse categories
            </h2>
            <p className="text-sm text-muted-foreground">
              Start with a category when you know the type of part you need.
            </p>
          </div>
          <CategoryNav taxonomies={taxonomies.data.taxonomies} />
        </section>
      )}

      <section aria-labelledby="products-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="products-heading" className="text-lg font-semibold text-foreground">
              Available parts
            </h2>
            <p className="text-sm text-muted-foreground">
              Published parts currently available across marketplace sellers.
            </p>
          </div>
          <Button asChild variant="ghost" className="min-h-9 px-2 text-sm">
            <Link to={ROUTES.search}>
              View all
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        </div>
        {products.isPending ? (
          <ProductGridSkeleton />
        ) : products.data && products.data.products.length > 0 ? (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 xl:gap-5">
            {products.data.products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">
            No parts are listed yet. Check back soon.
          </p>
        )}
      </section>
    </div>
  );
}
