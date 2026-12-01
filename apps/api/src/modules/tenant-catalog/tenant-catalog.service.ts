import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { generateULID } from '@spareparts/contracts';
import type {
  TenantProductDetailResponse,
  TenantProductListQuery,
  TenantProductListResponse,
  TenantProductUpdateInput,
  TenantProductUpdateResponse,
} from '@spareparts/contracts';
import {
  TenantProductDetailResponseSchema,
  TenantProductListResponseSchema,
  TenantProductUpdateResponseSchema,
} from '@spareparts/contracts';

import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';

/**
 * Interim pricing helpers: price and stock hints live in Variant.attributes
 * until Domain J (pricing) is implemented.
 */
function readPrice(attributes: unknown): number | null {
  const raw = (attributes as Record<string, unknown> | null)?.['price'];
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

function readStock(attributes: unknown): number | null {
  const raw = (attributes as Record<string, unknown> | null)?.['stock'];
  return typeof raw === 'number' && Number.isInteger(raw) ? raw : null;
}

const TERMINAL_STATUSES = new Set(['draft', 'published', 'inactive']);

/**
 * Tenant catalog boundary: product list, detail, and governed edits.
 *
 * @remarks
 * RLS isolates all reads and writes to the caller's tenant. Products are
 * tenant-owned catalog entities per the Domain G blueprint; ownership is
 * immutable and cross-tenant identifiers fail closed as not found.
 */
@Injectable()
export class TenantCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  private requireTenant(auth: AuthContext): string {
    if (auth.scope !== 'tenant' || !auth.tenantId) {
      throw new NotFoundException('Catalog entry not found');
    }
    return auth.tenantId;
  }

  /**
   * Lists the caller tenant's products with search, status filter, pagination.
   */
  async listProducts(
    query: TenantProductListQuery,
    auth: AuthContext,
  ): Promise<TenantProductListResponse> {
    const tenantId = this.requireTenant(auth);
    const where: Record<string, unknown> = { tenantId };
    if (query.status) {
      where['status'] = query.status;
    }
    if (query.search) {
      where['OR'] = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { slug: { contains: query.search, mode: 'insensitive' } },
        { variants: { some: { sku: { contains: query.search, mode: 'insensitive' } } } },
      ];
    }

    const [totalItems, products] = await Promise.all([
      this.prisma.db.product.count({ where }),
      this.prisma.db.product.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          updatedAt: true,
          variants: {
            orderBy: { sku: 'asc' },
            select: { sku: true, attributes: true },
          },
        },
      }),
    ]);

    return TenantProductListResponseSchema.parse({
      items: products.map((product) => ({
        id: product.id,
        name: product.name,
        slug: product.slug,
        status: product.status,
        sku: product.variants[0]?.sku ?? null,
        price: product.variants[0] ? readPrice(product.variants[0].attributes) : null,
        variantCount: product.variants.length,
        updatedAt: product.updatedAt.toISOString(),
      })),
      page: query.page,
      pageSize: query.pageSize,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / query.pageSize)),
    });
  }

  /**
   * Reads one product with its variants. Cross-tenant ids fail as not found.
   */
  async getProduct(productId: string, auth: AuthContext): Promise<TenantProductDetailResponse> {
    const tenantId = this.requireTenant(auth);
    const product = await this.prisma.db.product.findFirst({
      where: { id: productId, tenantId },
      include: { variants: { orderBy: { sku: 'asc' } } },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return TenantProductDetailResponseSchema.parse(this.toDetail(product));
  }

  /**
   * Applies a governed product edit inside one transaction.
   *
   * @remarks
   * Status transitions write `ProductStatusHistory` rows (the catalog's
   * authoritative audit surface); every mutation response carries the request
   * correlation reference for support traceability.
   */
  async updateProduct(
    productId: string,
    input: TenantProductUpdateInput,
    auth: AuthContext,
    correlationId: string,
  ): Promise<TenantProductUpdateResponse> {
    const tenantId = this.requireTenant(auth);

    const result = await this.prisma.db.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: { id: productId, tenantId },
        include: { variants: true },
      });
      if (!product) {
        throw new NotFoundException('Product not found');
      }

      if (input.status !== undefined) {
        if (!TERMINAL_STATUSES.has(input.status)) {
          throw new UnprocessableEntityException('Unknown product status');
        }
        if (input.status === product.status) {
          throw new UnprocessableEntityException(`Product is already ${input.status}`);
        }
      }

      if (input.variants) {
        const owned = new Map(product.variants.map((variant) => [variant.id, variant]));
        for (const change of input.variants) {
          if (!owned.has(change.id)) {
            throw new UnprocessableEntityException('Variant does not belong to this product');
          }
        }
      }

      const productUpdate: Record<string, unknown> = {};
      if (input.name !== undefined) productUpdate['name'] = input.name;
      if (input.description !== undefined) productUpdate['description'] = input.description;
      if (input.status !== undefined) {
        productUpdate['status'] = input.status;
        if (input.status === 'published' && !product.publishedAt) {
          productUpdate['publishedAt'] = new Date();
        }
      }

      let statusHistoryId: string | null = null;

      if (Object.keys(productUpdate).length > 0) {
        await tx.product.update({ where: { id: product.id }, data: productUpdate });
      }

      if (input.status !== undefined) {
        const history = await tx.productStatusHistory.create({
          data: {
            id: generateULID(),
            productId: product.id,
            tenantId,
            previousStatus: product.status,
            newStatus: input.status,
            changedBy: auth.accountId,
            actorType: 'user',
            reason: input.reason,
          },
          select: { id: true },
        });
        statusHistoryId = history.id;
      }

      if (input.variants) {
        for (const change of input.variants) {
          const existing = product.variants.find((variant) => variant.id === change.id);
          if (!existing) continue;
          const attributes = {
            ...((existing.attributes as Record<string, unknown> | null) ?? {}),
          };
          if (change.price !== undefined) {
            if (change.price === null) delete attributes['price'];
            else attributes['price'] = change.price;
          }
          if (change.stock !== undefined) {
            if (change.stock === null) delete attributes['stock'];
            else attributes['stock'] = change.stock;
          }
          await tx.variant.update({
            where: { id: existing.id },
            data: {
              ...(change.name !== undefined ? { name: change.name } : {}),
            attributes: attributes as Prisma.InputJsonValue,
            },
          });
        }
      }

      const refreshed = await tx.product.findFirstOrThrow({
        where: { id: product.id, tenantId },
        include: { variants: { orderBy: { sku: 'asc' } } },
      });

      return { detail: refreshed, statusHistoryId };
    });

    return TenantProductUpdateResponseSchema.parse({
      product: this.toDetail(result.detail),
      auditReference: result.statusHistoryId ?? correlationId,
      correlationReference: correlationId,
    });
  }

  private toDetail(product: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    status: string;
    publishedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    variants: Array<{
      id: string;
      sku: string;
      name: string;
      description: string | null;
      attributes: unknown;
    }>;
  }) {
    return {
      id: product.id,
      name: product.name,
      slug: product.slug,
      description: product.description,
      status: product.status,
      publishedAt: product.publishedAt ? product.publishedAt.toISOString() : null,
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
      variants: product.variants.map((variant) => ({
        id: variant.id,
        sku: variant.sku,
        name: variant.name,
        description: variant.description,
        price: readPrice(variant.attributes),
        stock: readStock(variant.attributes),
      })),
    };
  }
}
