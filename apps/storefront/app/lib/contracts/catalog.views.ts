import { z } from 'zod';

/**
 * Storefront-safe catalog view schemas (STOREUI12-003).
 *
 * @remarks
 * - Wire shapes only: ISO date strings stay strings, prices are the
 *   `CurrencyAmount` string format ("123.45") per contracts.
 * - These describe what the storefront renders; fields the UI never shows
 *   are ignored by Zod's default non-strict objects.
 */

export const MoneySchema = z.string().regex(/^\d{1,11}(\.\d{1,2})?$/);
export type Money = z.infer<typeof MoneySchema>;

export const ProductStatusViewSchema = z.enum(['draft', 'published', 'archived']);
export type ProductStatusView = z.infer<typeof ProductStatusViewSchema>;

export const VariantViewSchema = z.object({
  id: z.string().min(1),
  productId: z.string().min(1),
  sku: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullish(),
  /** Opaque merchant-defined attribute payload; the storefront does not render it, so values are not shape-constrained. */
  attributes: z.record(z.string(), z.unknown()).nullish(),
  /** Unit price in the tenant's currency; absent when unpublished. */
  price: z.number().optional(),
  /**
   * Inventory-authoritative availability. Untracked variants expose a null
   * quantity and are never purchasable; zero means genuinely out of stock.
   */
  availability: z
    .object({
      tracked: z.boolean(),
      sellable: z.boolean(),
      quantity: z.number().int().nonnegative().nullable(),
    })
    .optional(),
  images: z
    .array(
      z.object({
        url: z.string(),
        alt: z.string().optional(),
        sortOrder: z.number().optional(),
      }),
    )
    .optional(),
});
export type VariantView = z.infer<typeof VariantViewSchema>;

export const ProductViewSchema = z.object({
  id: z.string().min(1),
  /** Seller tenant — cart groups lines by this. */
  tenantId: z.string().min(1).optional(),
  /** Seller display name when the API exposes it. */
  tenantName: z.string().optional(),
  name: z.string().min(1),
  slug: z.string().min(1),
  status: z.string().min(1),
  description: z.string().nullish(),
  tags: z.array(z.string()).optional(),
  taxonomyIds: z.array(z.string()).optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  /** Embedded sellable variants when the list endpoint provides them. */
  variants: z.array(VariantViewSchema).optional(),
});
export type ProductView = z.infer<typeof ProductViewSchema>;

export const CatalogPaginationViewSchema = z.object({
  /** Zero-based page index used by the public catalog API. */
  page: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
});
export type CatalogPaginationView = z.infer<typeof CatalogPaginationViewSchema>;

export const ProductListViewSchema = z.object({
  products: z.array(ProductViewSchema),
  pagination: CatalogPaginationViewSchema.optional(),
});
export type ProductListView = z.infer<typeof ProductListViewSchema>;

export const VariantListViewSchema = z.object({
  data: z.array(VariantViewSchema),
  pagination: z.object({
    page: z.number().int(),
    limit: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
});
export type VariantListView = z.infer<typeof VariantListViewSchema>;

/** Product detail page payload = product + variant list. */
export const ProductDetailViewSchema = z.object({
  product: ProductViewSchema,
  variants: z.array(VariantViewSchema),
});
export type ProductDetailView = z.infer<typeof ProductDetailViewSchema>;

export const TaxonomyViewSchema = z.object({
  id: z.string().min(1),
  parentId: z.string().nullable().optional(),
  label: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()).nullish(),
  isPlatformOwned: z.boolean().optional(),
});
export type TaxonomyView = z.infer<typeof TaxonomyViewSchema>;

export const TaxonomyListViewSchema = z.object({
  taxonomies: z.array(TaxonomyViewSchema),
  total: z.number().int(),
});
export type TaxonomyListView = z.infer<typeof TaxonomyListViewSchema>;
