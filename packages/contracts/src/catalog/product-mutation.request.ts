import { z } from 'zod';
import { ProductSlugSchema, ProductStatusSchema } from './product-state.schema';
import type { ProductSlug, ProductStatus } from './product-state.schema';

/**
 * Product mutation request contracts.
 *
 * @remarks
 * - **Scope:** tenant
 * - **Authority:** contracts only; no persistence semantics
 * - **Invariants:** slugs are unique per tenant; status transitions are validated elsewhere
 */

/**
 * Validates a request to create a new product.
 *
 * @param name - Human-readable product name; required
 * @param slug - URL-safe identifier; must be unique per tenant
 * @param description - Optional detailed description
 * @param status - Initial publication status; defaults to "draft"
 *
 * @throws ValidationError when required fields are missing or invalid
 */
export const ProductCreateRequestSchema = z.object({
  name: z.string().min(1).max(255),
  slug: ProductSlugSchema.optional(),
  description: z.string().max(2000).optional(),
  status: ProductStatusSchema.default('draft'),
  /** Seller governance reason. Required by mutation surfaces even though legacy API callers may omit it. */
  reason: z.string().trim().min(10).max(500).optional(),
  /** Optional initial sellable configuration created atomically with the product. */
  initialVariant: z
    .object({
      sku: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .regex(
          /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
          'SKU must be alphanumeric with dashes, dots, or underscores',
        ),
      name: z.string().trim().min(1).max(255),
      description: z.string().max(1000).optional(),
      price: z.number().nonnegative().nullable().optional(),
      /**
       * Optional opening stock initialized exactly once through the inventory
       * domain when the actor holds the inventory mutation permission. Absent
       * or null leaves the variant untracked; an explicit zero initializes a
       * tracked zero-stock row.
       */
      openingStock: z.number().int().nonnegative().nullable().optional(),
    })
    .optional(),
});
export type ProductCreateRequest = z.infer<typeof ProductCreateRequestSchema>;

/**
 * Validates a request to update an existing product.
 *
 * @remarks
 * - All fields are optional; only provided fields are updated
 * - Slug changes may affect SEO/URLs; validation should enforce uniqueness
 * - Status transitions may be restricted by business rules
 *
 * @param name - Updated product name
 * @param slug - Updated slug; must remain unique per tenant
 * @param description - Updated description
 * @param status - Updated publication status
 */
export const ProductUpdateRequestSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  slug: ProductSlugSchema.optional(),
  description: z.string().max(2000).optional(),
  status: ProductStatusSchema.optional(),
  /** Seller governance reason. Required by mutation surfaces even though legacy API callers may omit it. */
  reason: z.string().trim().min(10).max(500).optional(),
});
export type ProductUpdateRequest = z.infer<typeof ProductUpdateRequestSchema>;
