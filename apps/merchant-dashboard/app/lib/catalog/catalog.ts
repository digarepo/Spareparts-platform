/**
 * Merchant catalog query composition backed by the canonical `/catalog` API.
 *
 * @remarks
 * The functions in this file translate the canonical contract into the
 * merchant dashboard's presentation model. They do not expose or depend on
 * the retired duplicate tenant-catalog CRUD surface.
 */

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {
  TenantPricingPolicySchema,
  TenantProductDetailResponseSchema,
  TenantProductListResponseSchema,
  TenantProductMediaEntrySchema,
  type TenantProductDetailResponse,
  type TenantProductListResponse,
} from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export type {
  TenantProductListItem as MerchantProductListItem,
  TenantProductListResponse as MerchantProductListResponse,
  TenantProductDetailResponse as MerchantProductDetail,
} from '@spareparts/contracts/tenant';

const CanonicalVariantAvailabilitySchema = z.object({
  tracked: z.boolean(),
  sellable: z.boolean(),
  quantity: z.number().int().nonnegative().nullable(),
});

const CanonicalVariantSchema = z.object({
  id: z.string().min(1),
  productId: z.string().min(1),
  sku: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullish(),
  price: z.number().nonnegative().nullish(),
  availability: CanonicalVariantAvailabilitySchema.nullish(),
});

const CanonicalProductSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().optional(),
  tenantName: z.string().optional(),
  name: z.string().min(1),
  slug: z.string().min(1),
  status: z.enum(['draft', 'published', 'inactive']),
  description: z.string().nullish(),
  publishedAt: z.string().datetime().nullish(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
  variants: z.array(CanonicalVariantSchema).optional(),
  media: z.array(TenantProductMediaEntrySchema).optional(),
});

const CanonicalListSchema = z.object({
  products: z.array(CanonicalProductSchema),
  pagination: z.object({
    page: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
});

export const CanonicalProductDetailSchema = CanonicalProductSchema.extend({
  variants: z.array(CanonicalVariantSchema),
  media: z.array(TenantProductMediaEntrySchema),
});

export const CanonicalProductMutationResponseSchema = z.object({
  product: CanonicalProductDetailSchema,
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
  inventoryInitialization: z
    .object({
      initialized: z.boolean(),
      inventoryId: z.string().min(1).optional(),
      auditReference: z.string().min(1).optional(),
      message: z.string().min(1).optional(),
    })
    .optional(),
});

type CanonicalProduct = z.infer<typeof CanonicalProductSchema>;
type CanonicalDetail = z.infer<typeof CanonicalProductDetailSchema>;

/** Converts canonical product detail into the merchant presentation model. */
export function toMerchantProductDetail(product: CanonicalDetail): TenantProductDetailResponse {
  return TenantProductDetailResponseSchema.parse({
    id: product.id,
    name: product.name,
    slug: product.slug,
    description: product.description ?? null,
    status: product.status,
    publishedAt: product.publishedAt ?? null,
    createdAt: product.createdAt ?? new Date(0).toISOString(),
    updatedAt: product.updatedAt ?? new Date(0).toISOString(),
    variants: product.variants.map((variant) => ({
      id: variant.id,
      sku: variant.sku,
      name: variant.name,
      description: variant.description ?? null,
      price: variant.price ?? null,
      availability: variant.availability ?? { tracked: false, sellable: false, quantity: null },
    })),
    media: product.media,
  });
}

function toMerchantList(
  response: z.infer<typeof CanonicalListSchema>,
  pageSize: number,
): TenantProductListResponse {
  return TenantProductListResponseSchema.parse({
    items: response.products.map((product: CanonicalProduct) => {
      const firstVariant = product.variants?.[0];
      return {
        id: product.id,
        name: product.name,
        slug: product.slug,
        status: product.status,
        sku: firstVariant?.sku ?? null,
        price: firstVariant?.price ?? null,
        variantCount: product.variants?.length ?? 0,
        updatedAt: product.updatedAt ?? new Date(0).toISOString(),
      };
    }),
    page: response.pagination.page + 1,
    pageSize,
    totalItems: response.pagination.total,
    totalPages: response.pagination.totalPages,
  });
}

function productListPath(filters: MerchantProductListFilters): string {
  const params = new URLSearchParams();
  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 20;
  params.set('page', String(page - 1));
  params.set('limit', String(pageSize));
  if (filters.search) params.set('search', filters.search);
  if (filters.status) params.set('status', filters.status);
  return `/catalog/products?${params.toString()}`;
}

export interface MerchantProductListFilters {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: 'draft' | 'published' | 'inactive';
}

/** Creates query options for the canonical catalog products list. */
export function merchantProductListQueryOptions(filters: MerchantProductListFilters = {}) {
  const pageSize = filters.pageSize ?? 20;
  return {
    queryKey: merchantQueryKeys.products(filters as Record<string, unknown>),
    queryFn: async () => {
      const response = await apiClient.get(productListPath(filters), {
        schema: CanonicalListSchema,
        auth: 'required',
      });
      return toMerchantList(response, pageSize);
    },
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/** Creates query options for one canonical catalog product detail. */
export function merchantProductDetailQueryOptions(productId: string) {
  return {
    queryKey: merchantQueryKeys.product(productId),
    queryFn: async () => {
      const response = await apiClient.get(`/catalog/products/${encodeURIComponent(productId)}`, {
        schema: CanonicalProductDetailSchema,
        auth: 'required',
      });
      return toMerchantProductDetail(response);
    },
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}


/** Reads the effective platform pricing policy for VAT-aware price entry. */
export function useMerchantPricingPolicyQuery() {
  return useQuery({
    queryKey: merchantQueryKeys.pricingPolicy(),
    queryFn: async () => {
      return apiClient.get('/catalog/pricing-policy', {
        schema: TenantPricingPolicySchema,
        auth: 'required',
      });
    },
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

/** Subscribes to the merchant products list. */
export function useMerchantProductListQuery(filters: MerchantProductListFilters = {}) {
  return useQuery(merchantProductListQueryOptions(filters));
}

/** Subscribes to one merchant product detail. */
export function useMerchantProductDetailQuery(productId: string) {
  return useQuery(merchantProductDetailQueryOptions(productId));
}

export interface MerchantProductListQueryState {
  pageIndex: number;
  pageSize: number;
  search?: string;
  status?: 'draft' | 'published' | 'inactive';
}

/** Parses shareable products-list URL state conservatively. */
export function parseMerchantProductListSearchParams(
  searchParams: URLSearchParams,
): MerchantProductListQueryState {
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
  const pageSizeRaw = Number.parseInt(searchParams.get('page_size') ?? '20', 10) || 20;
  const pageSize = Math.min(100, Math.max(1, pageSizeRaw));
  const search = searchParams.get('q')?.trim() || undefined;
  const statusRaw = searchParams.get('status');
  const status =
    statusRaw === 'draft' || statusRaw === 'published' || statusRaw === 'inactive'
      ? statusRaw
      : undefined;
  return { pageIndex: page - 1, pageSize, search, status };
}
