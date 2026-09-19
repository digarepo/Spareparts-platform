import { Link } from 'react-router';

import { Card, CardContent } from '@spareparts/ui';
import type { ProductView } from '../../../lib/contracts';
import { StatusPill } from '../../../shared/components/status-pill';
import { ROUTES } from '../../../shell/nav';

/**
 * Product card for grids/lists (STOREUI12-030).
 *
 * @remarks
 * Price is rendered only when a variant price is available — the card
 * never fabricates one.
 */
export function ProductCard({
  product,
  price,
}: {
  product: ProductView;
  price?: number;
}) {
  return (
    <Link to={ROUTES.product(product.id)} className="group block">
      <Card className="h-full transition-shadow group-hover:shadow-md">
        <CardContent className="flex h-full flex-col gap-2 p-4">
          <div className="flex aspect-square items-center justify-center rounded-md bg-muted text-muted-foreground">
            <span className="text-3xl" aria-hidden>
              ⚙
            </span>
          </div>
          <h3 className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
            {product.name}
          </h3>
          <div className="mt-auto flex items-center justify-between">
            {price !== undefined ? (
              <span className="text-sm font-semibold tabular-nums text-foreground">
                {new Intl.NumberFormat('en-ET', {
                  style: 'currency',
                  currency: 'ETB',
                  currencyDisplay: 'narrowSymbol',
                }).format(price)}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">
                See options
              </span>
            )}
            {product.status !== 'published' && (
              <StatusPill status={product.status} />
            )}
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
