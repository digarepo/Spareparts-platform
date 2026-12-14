/**
 * Tier-2 relatedness: other parts declared to fit the buyer's vehicle (Domain AO).
 *
 * @remarks
 * - **Authority:** fitment derivation comes only from declared edges via
 *   the public fitment read; display truth hydrates from the authoritative
 *   catalog batch read exactly like search hits. Nothing is inferred from
 *   text, taxonomy, or behavior, and the module never reads Elasticsearch,
 *   so it keeps rendering when search is degraded.
 * - **Invariants:** products the catalog no longer confirms are dropped
 *   rather than rendered stale. The module is additive discovery: it
 *   renders nothing while loading, when empty, without a vehicle
 *   selection, or when reads fail, because the host page owns primary
 *   error states.
 */

import { queryOptions, useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api';
import { ProductListViewSchema, type ProductView } from '../../lib/contracts';
import { PublicVehicleFitProductsResponseSchema } from '@spareparts/contracts/fitment';
import { ProductCard } from '../catalog/components/product-card';
import { useVehicleSelection, type VehicleSelection } from './fitment-api';

const PUBLIC_OPTS = { actorKind: 'public' as const };

/** Creates query options for declared-fit sibling products of one vehicle. */
export function vehicleFitProductsQueryOptions(
  selection: VehicleSelection | null,
  excludeProductId: string,
  limit = 5,
) {
  return queryOptions({
    queryKey: [
      'storefront',
      'fitment',
      'vehicle-products',
      selection?.vehicleId ?? 'none',
      selection?.year ?? 0,
      excludeProductId,
      limit,
    ] as const,
    queryFn: async (): Promise<ProductView[]> => {
      if (!selection) return [];
      const params = new URLSearchParams();
      if (selection.year !== undefined) params.set('year', String(selection.year));
      params.set('excludeProductId', excludeProductId);
      // Over-fetch so hydration drops still leave a full row.
      params.set('limit', String(limit + 2));
      const fit = await api.get(
        `/catalog/fitment/vehicles/${encodeURIComponent(selection.vehicleId)}/products?${params.toString()}`,
        PUBLIC_OPTS,
        PublicVehicleFitProductsResponseSchema,
      );
      if (fit.productIds.length === 0) return [];

      const hydrationParams = new URLSearchParams();
      hydrationParams.set('ids', fit.productIds.join(','));
      hydrationParams.set('limit', String(Math.min(50, fit.productIds.length)));
      const list = await api.get(
        `/catalog/products?${hydrationParams.toString()}`,
        PUBLIC_OPTS,
        ProductListViewSchema,
      );
      const byId = new Map(list.products.map((product) => [product.id, product]));
      return fit.productIds
        .map((id) => byId.get(id))
        .filter((product): product is ProductView => Boolean(product))
        .slice(0, limit);
    },
    enabled: selection !== null,
    staleTime: 60_000,
  });
}

/** Renders other parts declared to fit the buyer's vehicle. */
export function VehicleFitRelatedItems({
  excludeProductId,
  limit = 5,
}: {
  excludeProductId: string;
  limit?: number;
}) {
  const { selection, hydrated } = useVehicleSelection();
  const items = useQuery(vehicleFitProductsQueryOptions(selection, excludeProductId, limit));

  if (!hydrated || !selection) return null;
  const products = items.data ?? [];
  if (products.length === 0) return null;

  const heading = 'Other parts for your vehicle';
  return (
    <section aria-label={heading} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold tracking-tight text-foreground">{heading}</h2>
        <p className="text-xs text-muted-foreground">
          Sellers declared these parts as fitting your {selection.label}.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {products.map((product) => (
          <ProductCard key={product.id} product={product} />
        ))}
      </div>
    </section>
  );
}
