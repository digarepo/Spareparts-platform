import { z } from 'zod';

import { TenantProductMediaEntrySchema } from './media';

/**
 * Tenant catalog contracts (products list, detail, and governed edits).
 *
 * @remarks
 * Products are tenant-owned catalog entities per the Domain G blueprint: they
 * are semantic offerings, not inventory or pricing records. Interim pricing
 * contract: until Domain J (pricing) exists, unit price and stock hints live
 * in `Variant.attributes` and are exposed here as optional values — a missing
 * price means the item is not currently purchasable.
 */

/** Product lifecycle states aligned with the catalog data model. */
export const TenantProductStatusSchema = z.enum(['draft', 'published', 'inactive']);
export type TenantProductStatus = z.infer<typeof TenantProductStatusSchema>;

/** Query parameters for the tenant products list. */
export const TenantProductListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(120).optional(),
  status: TenantProductStatusSchema.optional(),
});
export type TenantProductListQuery = z.infer<typeof TenantProductListQuerySchema>;

/** One row in the tenant products list. */
export const TenantProductListItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1),
  status: TenantProductStatusSchema,
  /** SKU of the first variant, or null when the product has no variants yet. */
  sku: z.string().nullable(),
  /** Interim unit price of the first variant, null when not purchasable. */
  price: z.number().nonnegative().nullable(),
  /** Total number of variants on the product. */
  variantCount: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime(),
});
export type TenantProductListItem = z.infer<typeof TenantProductListItemSchema>;

/** Paginated tenant products list response. */
export const TenantProductListResponseSchema = z.object({
  items: z.array(TenantProductListItemSchema),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  totalItems: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
});
export type TenantProductListResponse = z.infer<typeof TenantProductListResponseSchema>;

/** Variant as exposed on the product detail surface. */
export const TenantProductVariantSchema = z.object({
  id: z.string().min(1),
  sku: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  price: z.number().nonnegative().nullable(),
  stock: z.number().int().nullable(),
});
export type TenantProductVariant = z.infer<typeof TenantProductVariantSchema>;

/** Tenant product detail response. */
export const TenantProductDetailResponseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1),
  description: z.string().nullable(),
  status: TenantProductStatusSchema,
  publishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  variants: z.array(TenantProductVariantSchema),
  /** Ordered media associations; position 0 is the primary visual. */
  media: z.array(TenantProductMediaEntrySchema),
});
export type TenantProductDetailResponse = z.infer<typeof TenantProductDetailResponseSchema>;

/** Governed product edit input. All fields optional; at least one required. */
export const TenantProductUpdateInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    status: TenantProductStatusSchema.optional(),
    reason: z.string().trim().min(10).max(500),
    variants: z
      .array(
        z.object({
          id: z.string().min(1),
          name: z.string().trim().min(1).max(200).optional(),
          price: z.number().nonnegative().max(100_000_000).nullable().optional(),
          stock: z.number().int().min(0).max(1_000_000).nullable().optional(),
        }),
      )
      .max(100)
      .optional(),
  })
  .refine(
    (input) =>
      input.name !== undefined ||
      input.description !== undefined ||
      input.status !== undefined ||
      (input.variants !== undefined && input.variants.length > 0),
    { message: 'At least one change is required' },
  );
export type TenantProductUpdateInput = z.infer<typeof TenantProductUpdateInputSchema>;

/** Governed edit outcome with audit references. */
export const TenantProductUpdateResponseSchema = z.object({
  product: TenantProductDetailResponseSchema,
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});
export type TenantProductUpdateResponse = z.infer<typeof TenantProductUpdateResponseSchema>;

/** Product creation input: core identity plus the initial variant. */
export const TenantProductCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).nullable().optional(),
  reason: z.string().trim().min(10).max(500),
  initialVariant: z.object({
    name: z.string().trim().min(1).max(200),
    sku: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(
        /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
        'SKU must be alphanumeric with dashes, dots, or underscores',
      ),
    price: z.number().nonnegative().max(100_000_000).nullable().optional(),
    stock: z.number().int().min(0).max(1_000_000).nullable().optional(),
  }),
});
export type TenantProductCreateInput = z.infer<typeof TenantProductCreateInputSchema>;

/** Product creation outcome with audit references. */
export const TenantProductCreateResponseSchema = z.object({
  product: TenantProductDetailResponseSchema,
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});
export type TenantProductCreateResponse = z.infer<typeof TenantProductCreateResponseSchema>;
