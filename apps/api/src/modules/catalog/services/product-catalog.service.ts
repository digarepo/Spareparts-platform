import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * Product catalog service for price verification and product information.
 *
 * @remarks
 * - **Scope:** Product price and information retrieval
 * - **Authority:** Read-only access to product catalog
 * - **Invariants:** Returns current prices from source of truth
 * - **Security:** Tenant isolation enforced; under customer/public contexts
 *   RLS exposes only published products — callers receive `null` for
 *   anything they may not see (unpublished, missing, cross-tenant).
 *
 * Pricing contract: until Domain J (pricing) is implemented, the current
 * unit price is carried in `Variant.attributes.price` (number) and the
 * available stock hint in `Variant.attributes.stock` (number). Both are
 * optional; a missing price means the item is not currently purchasable.
 */
@Injectable()
export class ProductCatalogService {
  private readonly logger = new Logger(ProductCatalogService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Gets current price and product information for a variant.
   *
   * @param variantId - Product variant identifier
   * @param tenantId - Tenant identifier for isolation
   * @returns Promise<ProductVariantInfo | null> Current product information,
   *   or null when the variant is not visible in the current context
   */
  async getVariantPrice(variantId: string, tenantId: string): Promise<ProductVariantInfo | null> {
    this.logger.log(`Getting price for variant: ${variantId} in tenant: ${tenantId}`);

    const variant = await this.prisma.db.variant.findFirst({
      where: {
        id: variantId,
        deletedAt: null,
        product: {
          tenantId,
        },
      },
      include: {
        product: true,
      },
    });

    if (!variant) {
      this.logger.debug(`Product variant not found: ${variantId}`, { tenantId });
      return null;
    }

    const attrs = variant.attributes as Record<string, unknown> | null;
    const rawPrice = attrs?.['price'];
    const rawStock = attrs?.['stock'];

    const productInfo: ProductVariantInfo = {
      id: variant.id,
      price:
        rawPrice !== undefined && rawPrice !== null && !Number.isNaN(Number(rawPrice))
          ? Number(rawPrice).toFixed(2)
          : null,
      stock:
        rawStock !== undefined && rawStock !== null && !Number.isNaN(Number(rawStock))
          ? Number(rawStock)
          : null,
      name: variant.product.name,
      variantName: variant.name,
      tenantId: variant.product.tenantId,
      productStatus: variant.product.status,
      productId: variant.productId,
    };

    this.logger.debug(`Retrieved price for variant: ${variantId}`, {
      price: productInfo.price,
      productName: productInfo.name,
    });

    return productInfo;
  }

  /**
   * Gets multiple variant prices for bulk operations.
   *
   * @param variantIds - Array of variant identifiers
   * @param tenantId - Tenant identifier for isolation
   * @returns Promise<ProductVariantInfo[]> Array of product information
   */
  async getVariantPrices(variantIds: string[], tenantId: string): Promise<ProductVariantInfo[]> {
    this.logger.log(`Getting prices for ${variantIds.length} variants in tenant: ${tenantId}`);

    const variants = await this.prisma.db.variant.findMany({
      where: {
        id: { in: variantIds },
        deletedAt: null,
        product: {
          tenantId,
        },
      },
      include: {
        product: true,
      },
    });

    const productInfos: ProductVariantInfo[] = variants.map((variant) => {
      const attrs = variant.attributes as Record<string, unknown> | null;
      const rawPrice = attrs?.['price'];
      const rawStock = attrs?.['stock'];
      return {
        id: String(variant.id),
        price:
          rawPrice !== undefined && rawPrice !== null && !Number.isNaN(Number(rawPrice))
            ? Number(rawPrice).toFixed(2)
            : null,
        stock:
          rawStock !== undefined && rawStock !== null && !Number.isNaN(Number(rawStock))
            ? Number(rawStock)
            : null,
        name: variant.product?.name || 'Unknown Product',
        variantName: String(variant.name),
        tenantId: variant.product?.tenantId ?? tenantId,
        productStatus: variant.product?.status ?? 'unknown',
        productId: variant.productId,
      };
    });

    this.logger.debug(`Retrieved prices for ${variantIds.length} variants`, {
      requested: variantIds.length,
      found: productInfos.length,
    });

    return productInfos;
  }
}

/**
 * Product variant information interface.
 */
export interface ProductVariantInfo {
  id: string;
  /** Current unit price, or null when the item carries no price. */
  price: string | null;
  /** Available stock hint from variant attributes, or null when untracked. */
  stock: number | null;
  name: string;
  variantName: string;
  tenantId: string;
  productStatus: string;
  productId: string;
}
