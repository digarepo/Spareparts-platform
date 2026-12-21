import { z } from 'zod';
import { ProductIdSchema, VariantIdSchema, type ProductId, type VariantId } from './identifiers';
import { QuantitySchema, type Quantity } from './quantity';
import { PriceSchema, type Price } from './pricing';
import { ProductSlugSchema, ProductStatusSchema } from './product-state.schema';
import { TenantProductMediaEntrySchema } from '../tenant/media';

/**
 * Core catalog entity contracts.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** contracts only
 * - **Invariants:** names are non-empty; descriptions are bounded
 */
export const ProductSchema = z.object({
  id: ProductIdSchema,
  /** Seller tenant — needed by storefronts to group carts per seller. */
  tenantId: z.string().min(1).optional(),
  /** Seller display name for storefront attribution. */
  tenantName: z.string().optional(),
  name: z.string().min(1).max(255),
  slug: ProductSlugSchema,
  status: ProductStatusSchema,
  description: z.string().max(1000).optional(),
  // TODO: Add tags array for product categorization
  tags: z.array(z.string()).optional(),
  // TODO: Add taxonomy classification for catalog navigation
  taxonomyIds: z.array(z.string().ulid()).optional(),
  /** First publication timestamp; null while unpublished. */
  publishedAt: z.string().datetime().nullable().optional(),
  // TODO: Add audit timestamps (will be populated by database)
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
});
export type Product = z.infer<typeof ProductSchema>;

/**
 * Inventory-authoritative sellable availability projection for a variant.
 *
 * @remarks
 * Operational InventoryItem rows are the only source of sellable stock.
 * `tracked` distinguishes variants with an inventory record from untracked
 * variants; untracked variants are never purchasable and expose a null
 * quantity rather than a misleading zero or positive number.
 */
export const VariantAvailabilitySchema = z.object({
  /** Whether an operational inventory row exists for this variant. */
  tracked: z.boolean(),
  /** Whether the inventory row is active and marked sellable. */
  sellable: z.boolean(),
  /** Sellable available quantity (on-hand minus reserved minus allocated); null when untracked. */
  quantity: z.number().int().nonnegative().nullable(),
});
export type VariantAvailability = z.infer<typeof VariantAvailabilitySchema>;

export const VariantSchema = z.object({
  id: VariantIdSchema,
  productId: ProductIdSchema,
  sku: z.string().min(1).max(100),
  name: z.string().min(1).max(255),
  description: z.string().max(1000).optional(),
  // TODO: Add variant-defining attributes (color, size, etc.)
  attributes: z.record(z.string(), z.string()).optional(),
  /** Unit price in the tenant's currency (major units). */
  price: z.number().nonnegative().optional(),
  /** Inventory-authoritative sellable availability; absent on surfaces that do not project stock. */
  availability: VariantAvailabilitySchema.optional(),
  // TODO: Add product images with alt text and sorting
  images: z
    .array(
      z.object({
        url: z.string().url(),
        alt: z.string().optional(),
        sortOrder: z.number().int().nonnegative().default(0),
      }),
    )
    .optional(),
});
export type Variant = z.infer<typeof VariantSchema>;

export const VariantWithQuantitySchema = VariantSchema.extend({
  quantity: QuantitySchema.optional(),
});
export type VariantWithQuantity = z.infer<typeof VariantWithQuantitySchema>;

export const ProductWithVariantsSchema = ProductSchema.extend({
  variants: z.array(VariantWithQuantitySchema),
});
export type ProductWithVariants = z.infer<typeof ProductWithVariantsSchema>;

// TODO: Request/Response schemas for API layer
export const CreateProductRequestSchema = ProductSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type CreateProductRequest = z.infer<typeof CreateProductRequestSchema>;

export const CreateVariantRequestSchema = VariantSchema.omit({ id: true }).extend({
  price: PriceSchema.omit({ id: true }),
});
export type CreateVariantRequest = z.infer<typeof CreateVariantRequestSchema>;

export const ProductResponseSchema = ProductSchema;
export type ProductResponse = z.infer<typeof ProductResponseSchema>;

/** Tenant/public product detail with variants and ordered media associations. */
export const CatalogProductDetailSchema = ProductSchema.extend({
  variants: z.array(VariantSchema),
  media: z.array(TenantProductMediaEntrySchema),
});
export type CatalogProductDetail = z.infer<typeof CatalogProductDetailSchema>;

/** Outcome of an opening-stock initialization attempted during a catalog mutation. */
export const InventoryInitializationOutcomeSchema = z.object({
  /** Whether operational inventory was initialized for the new variant. */
  initialized: z.boolean(),
  /** Inventory row id when initialization succeeded. */
  inventoryId: z.string().min(1).optional(),
  /** Inventory audit reference when initialization succeeded. */
  auditReference: z.string().min(1).optional(),
  /** Human-readable explanation when initialization was skipped or failed. */
  message: z.string().min(1).optional(),
});
export type InventoryInitializationOutcome = z.infer<typeof InventoryInitializationOutcomeSchema>;

/** Governed catalog mutation outcome with support/audit references. */
export const CatalogProductMutationResponseSchema = z.object({
  product: CatalogProductDetailSchema,
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
  /** Present when the mutation requested opening stock initialization. */
  inventoryInitialization: InventoryInitializationOutcomeSchema.optional(),
});
export type CatalogProductMutationResponse = z.infer<typeof CatalogProductMutationResponseSchema>;

/** Product list row with sellable-configuration summary for merchant and storefront cards. */
export const ProductListItemSchema = ProductSchema.extend({
  variants: z.array(VariantSchema).optional(),
});
export type ProductListItem = z.infer<typeof ProductListItemSchema>;

export const ProductListResponseSchema = z.object({
  products: z.array(ProductListItemSchema),
  pagination: z.object({
    page: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
});
export type ProductListResponse = z.infer<typeof ProductListResponseSchema>;

// Variant response schemas
export const VariantResponseSchema = VariantSchema;
export type VariantResponse = z.infer<typeof VariantResponseSchema>;

export const VariantListResponseSchema = z.object({
  data: z.array(VariantResponseSchema),
  pagination: z.object({
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
});
export type VariantListResponse = z.infer<typeof VariantListResponseSchema>;
