import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import type {
  RequestContext,
  ProductResponse,
  CatalogProductDetail,
  ProductListResponse,
  TaxonomyResponse,
  TaxonomyListResponse,
  ClassificationAssignmentResponse,
  ClassificationListResponse,
  ClassificationBulkAssignResponse,
  VariantResponse,
  VariantListResponse,
  ProductCreateRequest,
  ProductUpdateRequest,
  TaxonomyCreateRequest,
  TaxonomyUpdateRequest,
  VariantCreateRequest,
  VariantUpdateRequest,
  ClassificationAssignRequest,
  ClassificationBulkAssignRequest,
  CatalogFilterCriteria,
  CatalogListQuery,
  ProductId,
  TaxonomyId,
  VariantId,
  ProductStatus,
} from '@spareparts/contracts';

// Database entity types
interface ProductEntity {
  id: string;
  name: string;
  slug: string;
  description?: string;
  status: 'draft' | 'published' | 'inactive';
  tenantId: string;
  createdAt: Date;
  updatedAt: Date;
  publishedAt?: Date;
  tags?: string[];
  taxonomyIds?: string[];
}

interface TaxonomyEntity {
  id: string;
  label: string;
  parentId: string | null;
  tenantId?: string;
  isPlatformOwned?: boolean;
  metadata?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

import { PrismaService } from '../prisma/prisma.service';
import { AuthContextManager } from '../prisma/auth-context.extension';
import { CatalogRepository } from './catalog.repository';
import { TenantMediaService } from '../modules/tenant-catalog/media/tenant-media.service';
import { InventoryLifecycleService } from '../modules/inventory/services/commands/inventory-lifecycle.service';
import type { InventoryInitializationOutcome } from '@spareparts/contracts';
import {
  applyCatalogFilters,
  validateCatalogFilters,
} from '../../../../domains/catalog/filters/catalog-listing';
import { generateProductSlug } from '../../../../domains/catalog/functions/slug-generation';
import { canPublishProduct } from '../../../../domains/catalog/functions/publication-rules';

/**
 * Application service for catalog operations.
 *
 * @remarks
 * - **Scope:** tenant
 * - **Authority:** database via repositories
 * - **Threading/Async:** all methods are async
 * - **Tenancy:** all queries apply tenant-scoped RLS
 */
@Injectable()
export class CatalogService {
  private readonly logger = new Logger(CatalogService.name);

  constructor(
    private readonly catalogRepository: CatalogRepository,
    private readonly prisma: PrismaService,
    private readonly inventoryLifecycle: InventoryLifecycleService,
    private readonly mediaService?: TenantMediaService,
  ) {}

  /** Extracts variant ids from a loosely typed product entity with optional variants. */
  private variantIdsOf(product: unknown): string[] {
    const variants = (product as { variants?: Array<{ id: string }> }).variants ?? [];
    return variants.map((variant) => variant.id);
  }

  /**
   * Evaluates a durable tenant permission grant for the current actor.
   *
   * @remarks
   * Mirrors the PermissionsGuard evaluation exactly: live role assignments
   * on every call, deny-by-default, scope-composite permission codes. This
   * service-level evaluation exists because opening-stock initialization
   * composes two domain permissions behind one endpoint.
   */
  private async hasTenantPermission(ctx: RequestContext, permission: string): Promise<boolean> {
    if (ctx.actor.kind !== 'tenant') return false;
    const grant = await this.prisma.db.accountRole.findFirst({
      where: {
        accountId: ctx.actor.userId,
        role: {
          scopeCode: 'tenant',
          rolePermissions: {
            some: {
              permission: { code: permission, scopeCode: 'tenant' },
            },
          },
        },
      },
      select: { id: true },
    });
    return grant !== null;
  }

  /**
   * Batch-loads the inventory-authoritative sellable availability projection
   * through the mediated security-definer function.
   *
   * @remarks
   * The projection is the only cross-actor inventory read path: it exposes
   * tracked/active/sellable state and the available quantity, never on-hand,
   * reserved, cost, or movement detail. Grouped per tenant because inventory
   * scope is tenant-explicit; callers pass variants of exactly one tenant.
   */
  private async loadAvailabilityMap(
    tenantId: string,
    variantIds: string[],
  ): Promise<
    Map<string, { isActive: boolean; isSellable: boolean; quantity: number }>
  > {
    const map = new Map<string, { isActive: boolean; isSellable: boolean; quantity: number }>();
    if (variantIds.length === 0) return map;
    // Raw reads must execute inside a single RLS-context transaction: the
    // fail-closed Prisma extension admits raw operations only there. The
    // projection function is security-definer, so the session variables are
    // irrelevant to the read itself but required by the plumbing.
    const execute = async () =>
      await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as {
          $queryRawUnsafe: <T>(query: string, ...values: unknown[]) => Promise<T>;
        };
        // $queryRawUnsafe is the only raw operation admitted inside the public
        // read boundary; parameters stay bound, never interpolated.
        return await tx.$queryRawUnsafe<
          Array<{
            catalog_variant_id: string;
            is_active: boolean;
            is_sellable: boolean;
            available_quantity: number;
          }>
        >('SELECT * FROM app.variant_sellable_availability($1, $2::text[])', tenantId, variantIds);
      });
    // Authenticated requests carry an interceptor-bound ALS context; anonymous
    // storefront reads establish the bounded public read boundary instead.
    const rows = AuthContextManager.getContext()
      ? await execute()
      : await AuthContextManager.withPublicReadContext(execute, {
          allowTransactionalRawReads: true,
        });
    for (const row of rows) {
      map.set(row.catalog_variant_id, {
        isActive: row.is_active,
        isSellable: row.is_sellable,
        quantity: row.available_quantity,
      });
    }
    return map;
  }

  /**
   * Resolves availability for a mixed-tenant variant set, grouping by the
   * owning tenant. Loads run sequentially: each raw query participates in
   * the lazy Prisma execution boundary of its surrounding ALS context.
   */
  private async loadAvailabilityByVariant(
    variantTenantPairs: Array<{ variantId: string; tenantId: string }>,
  ): Promise<
    Map<string, { isActive: boolean; isSellable: boolean; quantity: number }>
  > {
    const byTenant = new Map<string, string[]>();
    for (const pair of variantTenantPairs) {
      const list = byTenant.get(pair.tenantId) ?? [];
      list.push(pair.variantId);
      byTenant.set(pair.tenantId, list);
    }
    const combined = new Map<string, { isActive: boolean; isSellable: boolean; quantity: number }>();
    for (const [tenantId, variantIds] of byTenant) {
      const partial = await this.loadAvailabilityMap(tenantId, variantIds);
      for (const [variantId, entry] of partial) combined.set(variantId, entry);
    }
    return combined;
  }

  /**
   * Initializes operational inventory for a freshly created variant exactly
   * once through the inventory domain.
   *
   * @remarks
   * Composition is sequential rather than transaction-atomic by design: the
   * only failure-interleaving end state is a valid untracked draft variant,
   * which is recoverable through the inventory initialization surface, and
   * exactly-once semantics are enforced by the inventory domain's unique
   * constraint and conflict behavior. Initialization failures never hide:
   * the outcome is reported on the mutation response.
   */
  private async initializeOpeningStock(
    tenantId: string,
    variantId: string,
    openingStock: number,
    reason: string | undefined,
    ctx: RequestContext,
  ): Promise<InventoryInitializationOutcome> {
    try {
      const result = await this.inventoryLifecycle.initializeInventory(
        {
          tenantId,
          catalogVariantId: variantId,
          openingQuantity: openingStock,
          isSellable: true,
          reason: reason
            ? `Opening stock at catalog creation: ${reason}`
            : 'Opening stock at catalog creation',
          referenceId: variantId,
          metadata: {
            initiatedBy: ctx.actor.kind === 'tenant' ? ctx.actor.userId : 'system',
            reasonCode: 'opening',
          },
        },
        ctx,
      );
      return {
        initialized: true,
        inventoryId: result.inventoryId,
        auditReference: result.auditReference,
      };
    } catch (error) {
      this.logger.warn(
        `Opening stock initialization failed for variant=${variantId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return {
        initialized: false,
        message:
          'The product was created, but opening stock could not be initialized. Initialize inventory from the inventory management surface.',
      };
    }
  }

  /**
   * Validates that tenant context is available and returns the tenant ID.
   *
   * @param ctx - Request context
   * @returns Tenant ID
   * @throws BadRequestException when tenant context is missing
   */
  private requireTenantId(ctx: RequestContext): string {
    if (!ctx.tenantId!) {
      throw new BadRequestException('Tenant context is required');
    }
    return ctx.tenantId!;
  }

  /**
   * Creates a product within the current tenant context.
   *
   * @param request - Validated product creation payload
   * @param ctx - Request context with tenant information
   * @returns The created product representation
   *
   * @throws ConflictException - When product slug already exists in tenant
   * @throws BadRequestException - When request validation fails
   *
   * @remarks
   * - Product is created with 'draft' status by default
   * - Slug uniqueness is enforced per tenant
   * - Audit trail is created automatically via database triggers
   */
  async createProduct(
    request: ProductCreateRequest,
    ctx: RequestContext,
  ): Promise<ProductResponse> {
    this.logger.debug(`Creating product: ${request.slug} for tenant: ${ctx.tenantId!}`);

    const tenantId = this.requireTenantId(ctx);

    // Preserve an explicit merchant slug when supplied; otherwise derive a
    // stable URL-safe slug server-side. The suffix loop is a precheck only:
    // database uniqueness remains the final authority under concurrency.
    const requestedSlug = request.slug?.trim();
    const baseSlug = requestedSlug || generateProductSlug(request.name);
    let slug = baseSlug;
    for (let suffix = 2; await this.catalogRepository.findBySlug(slug, tenantId); suffix += 1) {
      if (requestedSlug) {
        throw new ConflictException(
          `Product with slug '${requestedSlug}' already exists in tenant`,
        );
      }
      slug = `${baseSlug}-${suffix}`.slice(0, 100);
    }

    if (request.initialVariant) {
      const existingSku = await this.catalogRepository.findBySku(
        request.initialVariant.sku,
        tenantId,
      );
      if (existingSku) {
        throw new ConflictException(
          `Variant with SKU '${request.initialVariant.sku}' already exists in tenant`,
        );
      }
    }

    const openingStock = request.initialVariant?.openingStock;
    const wantsOpeningStock = openingStock !== undefined && openingStock !== null;
    if (wantsOpeningStock && !(await this.hasTenantPermission(ctx, 'act:inventory'))) {
      throw new ForbiddenException(
        'Opening stock initialization requires the act:inventory permission. ' +
          'Create the product without opening stock and have an inventory manager initialize it.',
      );
    }

    const productData = {
      ...request,
      slug,
      status: request.status || 'draft',
      tenantId,
    };

    const product = await this.catalogRepository.create(productData, ctx);

    this.logger.debug(`Product created: ${product.id} for tenant: ${ctx.tenantId!}`);

    let inventoryInitialization: InventoryInitializationOutcome | undefined;
    const createdVariantId = this.variantIdsOf(product)[0];
    if (wantsOpeningStock && createdVariantId) {
      inventoryInitialization = await this.initializeOpeningStock(
        tenantId,
        createdVariantId,
        openingStock,
        request.reason,
        ctx,
      );
    }

    const availability = await this.loadAvailabilityMap(tenantId, this.variantIdsOf(product));
    const detail = this.attachAuditReference(
      this.mapToProductDetail(product, [], availability),
      product,
    );
    if (inventoryInitialization) {
      (detail as { inventoryInitialization?: InventoryInitializationOutcome }).inventoryInitialization =
        inventoryInitialization;
    }
    return detail;
  }

  /**
   * Updates an existing product within the current tenant.
   *
   * @param productId - ULID of the product to update
   * @param request - Validated product update payload
   * @param ctx - Request context with tenant information
   * @returns The updated product representation
   *
   * @throws NotFoundException - When product not found or not in tenant
   * @throws ConflictException - When new slug conflicts with existing product
   * @throws BadRequestException - When status transition is invalid
   *
   * @remarks
   * - Only provided fields are updated (partial update)
   * - Status transitions are validated against business rules
   * - Slug changes are validated for uniqueness
   */
  async updateProduct(
    productId: ProductId,
    request: ProductUpdateRequest,
    ctx: RequestContext,
  ): Promise<ProductResponse> {
    this.logger.debug(`Updating product: ${productId} for tenant: ${ctx.tenantId!}`);

    const tenantId = this.requireTenantId(ctx);
    const existingProduct = await this.catalogRepository.findById(productId, tenantId);
    if (!existingProduct) {
      throw new NotFoundException(`Product with ID '${productId}' not found in tenant`);
    }

    // Validate slug uniqueness if slug is being changed
    if (request.slug && request.slug !== existingProduct.slug) {
      const slugConflict = await this.catalogRepository.findBySlug(request.slug, tenantId);
      if (slugConflict && slugConflict.id !== productId) {
        throw new ConflictException(`Product with slug '${request.slug}' already exists in tenant`);
      }
    }

    // Validate status transition if status is being changed
    if (request.status && request.status !== existingProduct.status) {
      this.validateStatusTransition(existingProduct.status, request.status, existingProduct);
    }

    const updatedProduct = await this.catalogRepository.update(productId, request, ctx);

    this.logger.debug(`Product updated: ${productId} for tenant: ${ctx.tenantId!}`);

    const media = this.mediaService
      ? await this.mediaService.listForProduct(productId, tenantId)
      : [];
    const availability = await this.loadAvailabilityMap(
      tenantId,
      this.variantIdsOf(updatedProduct),
    );
    return this.attachAuditReference(
      this.mapToProductDetail(updatedProduct, media, availability),
      updatedProduct,
    );
  }

  /**
   * Lists products scoped to the current tenant with filtering and pagination.
   *
   * @param query - Validated catalog listing query parameters
   * @param ctx - Request context with tenant information
   * @returns Paginated list of products matching criteria
   *
   * @throws BadRequestException - When query parameters are invalid
   *
   * @remarks
   * - Results are tenant-scoped and RLS-enforced
   * - Pagination uses zero-based page indexing
   * - Search supports name and description matching
   */
  async listProducts(query: CatalogListQuery, ctx: RequestContext): Promise<ProductListResponse> {
    this.logger.debug(
      `Listing products for tenant: ${ctx.tenantId!} with query: ${JSON.stringify(query)}`,
    );

    // Convert query to domain filter criteria
    // Express binds flat query params; normalize into the contract shape.
    const q = query as CatalogListQuery & {
      page?: number | string;
      limit?: number | string;
      status?: string;
      taxonomyId?: string;
      search?: string;
      ids?: string | string[];
    };
    const normalized: CatalogListQuery = {
      pagination: {
        page: Number(q.pagination?.page ?? q.page ?? 0) || 0,
        limit: Number(q.pagination?.limit ?? q.limit ?? 20) || 20,
      },
      filter: {
        status: (q.filter?.status ?? q.status) as CatalogFilterCriteria['status'],
        taxonomyId: (q.filter?.taxonomyId ??
          q.taxonomyId) as CatalogListQuery['filter']['taxonomyId'],
        search: q.filter?.search ?? q.search,
        ids: normalizeProductIdsFilter(q.filter?.ids ?? q.ids),
      },
    };

    const filterCriteria = applyCatalogFilters(normalized);

    // Validate filter constraints
    validateCatalogFilters(filterCriteria);

    // Public readers (storefront) may only ever see published products.
    // RLS also enforces this; the explicit filter keeps intent clear.
    if (!ctx.tenantId) {
      filterCriteria.status = 'published';
    }

    // Keep bounded public reads sequential: each read establishes its own
    // short-lived ALS context, and concurrent context creation can otherwise
    // lose the lazy Prisma execution boundary.
    const products = await this.catalogRepository.list(filterCriteria, ctx);
    const total = await this.catalogRepository.count(filterCriteria, ctx);

    this.logger.debug(`Found ${products.length} products for tenant: ${ctx.tenantId!}`);

    const limit = filterCriteria.pagination.limit;
    const mediaByProduct = await this.loadMediaByProduct(
      products.map((product: ProductEntity) => product.id),
    );
    const variantTenantPairs: Array<{ variantId: string; tenantId: string }> = [];
    for (const product of products as Array<ProductEntity & { variants?: Array<{ id: string }> }>) {
      for (const variant of product.variants ?? []) {
        variantTenantPairs.push({ variantId: variant.id, tenantId: product.tenantId });
      }
    }
    const availabilityByVariant = await this.loadAvailabilityByVariant(variantTenantPairs);
    return {
      products: products.map((product: ProductEntity & { variants?: unknown[] }) => ({
        ...this.mapToProductResponse(product),
        variants: (product.variants ?? []).map((variant) =>
          this.mapToVariantResponse(
            variant as Parameters<CatalogService['mapToVariantResponse']>[0],
            this.projectVariantImages(
              mediaByProduct.get(product.id),
              (variant as { id: string }).id,
            ),
            availabilityByVariant.get((variant as { id: string }).id) ?? null,
          ),
        ),
      })),
      pagination: {
        page: Math.floor(filterCriteria.pagination.offset / limit),
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Publishes a product, making it visible publicly.
   *
   * @param productId - ULID of the product to publish
   * @param ctx - Request context with tenant information
   * @returns The updated product with published status
   *
   * @throws NotFoundException - When product not found or not in tenant
   * @throws BadRequestException - When product cannot be published
   * @throws ConflictException - When product is already published
   *
   * @remarks
   * - Validates product has required data for publication
   * - Sets publishedAt timestamp
   * - Records publication event in audit trail
   */
  async publishProduct(productId: ProductId, ctx: RequestContext): Promise<ProductResponse> {
    this.logger.debug(`Publishing product: ${productId} for tenant: ${ctx.tenantId!}`);

    const product = await this.catalogRepository.findById(productId, ctx.tenantId!);
    if (!product) {
      throw new NotFoundException(`Product with ID '${productId}' not found in tenant`);
    }

    if (product.status === 'published') {
      throw new ConflictException('Product is already published');
    }

    // Validate product is ready for publication
    const canPublish = canPublishProduct(product);
    if (!canPublish) {
      throw new BadRequestException(
        'Product cannot be published: missing required data or invalid state',
      );
    }

    if (!ctx.tenantId!) {
      throw new BadRequestException('Tenant context is required');
    }

    const updatedProduct = await this.catalogRepository.publish(productId, ctx);

    this.logger.debug(`Product published: ${productId} for tenant: ${ctx.tenantId!}`);

    const media = this.mediaService
      ? await this.mediaService.listForProduct(productId, ctx.tenantId!)
      : [];
    const availability = await this.loadAvailabilityMap(
      ctx.tenantId!,
      this.variantIdsOf(updatedProduct),
    );
    return this.attachAuditReference(
      this.mapToProductDetail(updatedProduct, media, availability),
      updatedProduct,
    );
  }

  /**
   * Retrieves a single product by ID within the current tenant.
   *
   * @param productId - ULID of the product to retrieve
   * @param ctx - Request context with tenant information
   * @returns The product representation with variants
   *
   * @throws NotFoundException - When product not found or not in tenant
   *
   * @remarks
   * - Returns product regardless of status (tenant-scoped access)
   * - Includes variants and current inventory levels
   */
  async getProduct(productId: ProductId, ctx: RequestContext): Promise<ProductResponse> {
    this.logger.debug(`Retrieving product: ${productId} for tenant: ${ctx.tenantId!}`);

    const product = await this.catalogRepository.findById(productId, ctx.tenantId);
    if (!product || (!ctx.tenantId && product.status !== 'published')) {
      throw new NotFoundException(`Product with ID '${productId}' not found`);
    }

    // Media belongs to the product's own tenant regardless of who reads it;
    // public serving uses the capability-key posture, so scoping the load by
    // the product tenant keeps marketplace visitors' reads truthful.
    const media = this.mediaService
      ? ctx.tenantId
        ? await this.mediaService.listForProduct(product.id, product.tenantId)
        : await this.mediaService.listPublicForProduct(product.id)
      : [];
    const mediaByProduct = await this.loadMediaByProduct([product.id]);
    // Availability is scoped by the product's own tenant regardless of who
    // reads it, mirroring the media posture: public marketplace visitors see
    // the same inventory truth as the merchant.
    const availability = await this.loadAvailabilityMap(
      product.tenantId,
      this.variantIdsOf(product),
    );
    const detail = this.mapToProductDetail(product, media, availability);
    detail.variants = detail.variants.map((variant) => ({
      ...variant,
      ...(this.projectVariantImages(mediaByProduct.get(product.id), variant.id)
        ? { images: this.projectVariantImages(mediaByProduct.get(product.id), variant.id) }
        : {}),
    }));
    return detail;
  }

  private attachAuditReference(
    detail: CatalogProductDetail,
    entity: { auditReference?: string } | null | undefined,
  ): CatalogProductDetail {
    if (!entity?.auditReference) {
      throw new Error('Catalog mutation completed without an audit reference');
    }
    return { ...detail, auditReference: entity.auditReference } as CatalogProductDetail;
  }

  /**
   * Maps a product entity with its relations to the canonical detail contract.
   */
  private mapToProductDetail(
    product: ProductEntity & { variants?: unknown[] },
    media: CatalogProductDetail['media'],
    availability?: Map<string, { isActive: boolean; isSellable: boolean; quantity: number }>,
  ): CatalogProductDetail {
    return {
      ...this.mapToProductResponse(product),
      publishedAt: product.publishedAt ? product.publishedAt.toISOString() : null,
      variants: (product.variants ?? []).map((variant) =>
        this.mapToVariantResponse(
          variant as Parameters<CatalogService['mapToVariantResponse']>[0],
          undefined,
          availability?.get((variant as { id: string }).id) ?? null,
        ),
      ),
      media,
    };
  }

  /**
   * Validates product status transitions according to business rules.
   *
   * @param fromStatus - Current product status
   * @param toStatus - Desired product status
   * @param product - Product data for validation context
   *
   * @throws BadRequestException - When transition is not allowed
   *
   * @remarks
   * - Published → Draft requires unpublish action first
   * - Published → Inactive is allowed (withdraw from sale)
   * - Draft → Published requires publication validation
   * - Inactive → Draft is allowed (re-edit)
   * - Inactive → Published requires publication validation
   */
  private validateStatusTransition(
    fromStatus: ProductStatus,
    toStatus: ProductStatus,
    product: ProductEntity,
  ): void {
    // No change in status
    if (fromStatus === toStatus) {
      return;
    }

    const allowedTransitions: Record<ProductStatus, ProductStatus[]> = {
      draft: ['published', 'inactive'],
      published: ['inactive'],
      inactive: ['draft', 'published'],
    };

    const allowedStatuses = allowedTransitions[fromStatus];
    if (!allowedStatuses.includes(toStatus)) {
      throw new BadRequestException(
        `Invalid status transition from '${fromStatus}' to '${toStatus}'`,
      );
    }

    // Additional validation for publishing
    if (toStatus === 'published') {
      const canPublish = canPublishProduct({
        id: product.id,
        name: product.name,
        slug: product.slug,
        status: product.status,
        description: product.description,
        tags: product.tags || [],
        taxonomyIds: product.taxonomyIds || [],
        createdAt: product.createdAt.toISOString(),
        updatedAt: product.updatedAt.toISOString(),
      });
      if (!canPublish) {
        throw new BadRequestException(
          'Product cannot be published: missing required data or invalid state',
        );
      }
    }
  }

  /**
   * Maps database product entity to API response contract.
   *
   * @param product - Database product entity
   * @returns Product response contract
   *
   * @remarks
   * - Transforms database timestamps to ISO strings
   * - Includes computed visibility flags
   * - Filters sensitive internal fields
   */
  private mapToProductResponse(product: ProductEntity): ProductResponse {
    return {
      id: product.id,
      tenantId: product.tenantId,
      tenantName: (product as ProductEntity & { tenant?: { name: string } | null }).tenant?.name,
      name: product.name,
      slug: product.slug,
      status: product.status,
      publishedAt: product.publishedAt ? product.publishedAt.toISOString() : null,
      description: product.description,
      tags: product.tags || [],
      taxonomyIds: deriveTaxonomyIds(product),
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
    };
  }

  /**
   * Maps a variant database entity to its API response.
   *
   * @remarks
   * Demo prices/stock are surfaced from `attributes.price`/`attributes.stock`
   * until the dedicated pricing domain lands.
   */

  /** Batch-loads active image media for a page of products, grouped by product. */
  private async loadMediaByProduct(
    productIds: string[],
  ): Promise<
    Map<string, { variantId: string | null; position: number; url: string; alt: string }[]>
  > {
    if (!this.mediaService) return new Map();
    return this.mediaService.listActiveImagesForProducts(productIds);
  }

  /**
   * Projects product media onto a variant per the catalog contract: media
   * rows without a variant apply to every variant of the product, while
   * variant-specific rows apply only to their variant.
   */
  private projectVariantImages(
    images: { variantId: string | null; position: number; url: string; alt: string }[] | undefined,
    variantId: string,
  ) {
    if (!images || images.length === 0) return undefined;
    const applicable = images.filter(
      (entry) => entry.variantId === null || entry.variantId === variantId,
    );
    if (applicable.length === 0) return undefined;
    return applicable.map((entry) => ({
      url: entry.url,
      alt: entry.alt,
      sortOrder: entry.position,
    }));
  }

  private mapToVariantResponse(
    variant: {
      id: string;
      productId: string;
      sku: string;
      name: string;
      attributes?: Record<string, unknown> | null;
      price?: unknown;
    },
    images?: { url: string; alt: string; sortOrder: number }[],
    availability?: { isActive: boolean; isSellable: boolean; quantity: number } | null,
  ): VariantListResponse['data'][number] {
    const attrs = (variant.attributes ?? {}) as Record<string, string>;
    const attrPrice = attrs['price'];
    const num = (v: unknown): number | undefined =>
      v !== undefined && v !== null && !Number.isNaN(Number(v)) ? Number(v) : undefined;
    return {
      id: variant.id,
      productId: variant.productId,
      sku: variant.sku,
      name: variant.name,
      attributes: attrs,
      price: num(variant.price) ?? num(attrPrice),
      // Availability is inventory-authoritative: tracked means an operational
      // inventory row exists; sellable requires active and sellable; untracked
      // variants expose a null quantity and are never purchasable. Legacy
      // attribute stock hints are never read.
      availability: {
        tracked: availability !== null && availability !== undefined,
        sellable: Boolean(availability?.isActive && availability?.isSellable),
        quantity:
          availability !== null && availability !== undefined ? availability.quantity : null,
      },
      ...(images ? { images } : {}),
    };
  }

  /**
   * Creates a new variant under a product.
   *
   * @param request - Validated variant creation payload
   * @param ctx - Request context with tenant information
   * @returns The updated product with new variant
   *
   * @throws NotFoundException - When product not found or not in tenant
   * @throws ConflictException - When SKU already exists in tenant
   * @throws BadRequestException - When request validation fails
   *
   * @remarks
   * - SKU must be unique per tenant
   * - Variant is associated with existing product
   * - Audit trail is created automatically
   */
  async createVariant(
    request: VariantCreateRequest,
    ctx: RequestContext,
  ): Promise<ProductResponse> {
    this.logger.debug(
      `Creating variant: ${request.sku} for product: ${request.productId} in tenant: ${ctx.tenantId!}`,
    );

    // Validate product exists in tenant
    const product = await this.catalogRepository.findById(request.productId, ctx.tenantId!);
    if (!product) {
      throw new NotFoundException(`Product with ID '${request.productId}' not found in tenant`);
    }

    // Validate SKU uniqueness within tenant
    const existingVariant = await this.catalogRepository.findBySku(request.sku, ctx.tenantId!);
    if (existingVariant) {
      throw new ConflictException(`Variant with SKU '${request.sku}' already exists in tenant`);
    }

    const wantsOpeningStock = request.openingStock !== undefined && request.openingStock !== null;
    if (wantsOpeningStock && !(await this.hasTenantPermission(ctx, 'act:inventory'))) {
      throw new ForbiddenException(
        'Opening stock initialization requires the act:inventory permission. ' +
          'Create the variant without opening stock and have an inventory manager initialize it.',
      );
    }

    const variant = await this.catalogRepository.createVariant(request, ctx);

    this.logger.debug(
      `Variant created: ${variant.id} for product: ${request.productId} in tenant: ${ctx.tenantId!}`,
    );

    let inventoryInitialization: InventoryInitializationOutcome | undefined;
    if (wantsOpeningStock) {
      inventoryInitialization = await this.initializeOpeningStock(
        ctx.tenantId!,
        variant.id,
        request.openingStock!,
        request.reason,
        ctx,
      );
    }

    // Return updated product with variants
    const updatedProduct = await this.catalogRepository.findById(request.productId, ctx.tenantId!);
    const media = this.mediaService
      ? await this.mediaService.listForProduct(request.productId, ctx.tenantId!)
      : [];
    const availability = await this.loadAvailabilityMap(
      ctx.tenantId!,
      this.variantIdsOf(updatedProduct),
    );
    const detail = this.attachAuditReference(
      this.mapToProductDetail(updatedProduct, media, availability),
      variant,
    );
    if (inventoryInitialization) {
      (detail as { inventoryInitialization?: InventoryInitializationOutcome }).inventoryInitialization =
        inventoryInitialization;
    }
    return detail;
  }

  /**
   * Updates an existing variant within the current tenant.
   *
   * @param variantId - ULID of the variant to update
   * @param request - Validated variant update payload
   * @param ctx - Request context with tenant information
   * @returns The updated product with variant changes
   *
   * @throws NotFoundException - When variant not found or not in tenant
   * @throws ConflictException - When new SKU conflicts with existing variant
   * @throws BadRequestException - When request validation fails
   *
   * @remarks
   * - Only provided fields are updated (partial update)
   * - SKU changes must remain unique per tenant
   * - Product association cannot be changed
   */
  async updateVariant(
    variantId: string,
    request: VariantUpdateRequest,
    ctx: RequestContext,
  ): Promise<ProductResponse> {
    this.logger.debug(`Updating variant: ${variantId} in tenant: ${ctx.tenantId!}`);

    const existingVariant = await this.catalogRepository.findVariantById(variantId, ctx.tenantId!);
    if (!existingVariant) {
      throw new NotFoundException(`Variant with ID '${variantId}' not found in tenant`);
    }

    // Validate SKU uniqueness if SKU is being changed
    if (request.sku && request.sku !== existingVariant.sku) {
      const skuConflict = await this.catalogRepository.findBySku(request.sku, ctx.tenantId!);
      if (skuConflict && skuConflict.id !== variantId) {
        throw new ConflictException(`Variant with SKU '${request.sku}' already exists in tenant`);
      }
    }

    const updatedVariant = await this.catalogRepository.updateVariant(variantId, request, ctx);

    this.logger.debug(`Variant updated: ${variantId} in tenant: ${ctx.tenantId!}`);

    // Return updated product with variants
    const product = await this.catalogRepository.findById(existingVariant.productId, ctx.tenantId!);
    const media = this.mediaService
      ? await this.mediaService.listForProduct(existingVariant.productId, ctx.tenantId!)
      : [];
    const availability = await this.loadAvailabilityMap(
      ctx.tenantId!,
      this.variantIdsOf(product),
    );
    return this.attachAuditReference(
      this.mapToProductDetail(product, media, availability),
      updatedVariant,
    );
  }

  /**
   * Retrieves a single variant by ID within the current tenant.
   *
   * @param variantId - ULID of the variant to retrieve
   * @param ctx - Request context with tenant information
   * @returns The product containing the variant
   *
   * @throws NotFoundException - When variant not found or not in tenant
   *
   * @remarks
   * - Returns variant with associated product information
   * - Includes pricing and inventory information if available
   */
  async getVariant(
    variantId: string,
    ctx: RequestContext,
  ): Promise<VariantListResponse['data'][number]> {
    this.logger.debug(`Retrieving variant: ${variantId} for tenant: ${ctx.tenantId ?? 'public'}`);

    const variant = await this.catalogRepository.findVariantById(variantId, ctx.tenantId);
    if (!variant || (!ctx.tenantId && variant.product?.status !== 'published')) {
      throw new NotFoundException(`Variant with ID '${variantId}' not found`);
    }

    const availability = await this.loadAvailabilityMap(variant.tenantId, [variant.id]);
    return this.mapToVariantResponse(variant, undefined, availability.get(variant.id) ?? null);
  }

  /**
   * Lists variants for a specific product within the current tenant.
   *
   * @param productId - ULID of the product to list variants for
   * @param ctx - Request context with tenant information
   * @returns Product with all variants
   *
   * @throws NotFoundException - When product not found or not in tenant
   *
   * @remarks
   * - Returns all variants for the specified product
   * - Includes pricing and inventory information if available
   * - Results are tenant-scoped and RLS-enforced
   */
  async listVariants(productId: string, ctx: RequestContext): Promise<VariantListResponse> {
    this.logger.debug(`Listing variants for product: ${productId} in tenant: ${ctx.tenantId!}`);

    const product = await this.catalogRepository.findById(productId, ctx.tenantId);
    if (!product || (!ctx.tenantId && product.status !== 'published')) {
      throw new NotFoundException(`Product with ID '${productId}' not found`);
    }

    const mediaByProduct = await this.loadMediaByProduct([product.id]);
    const availability = await this.loadAvailabilityMap(
      product.tenantId,
      this.variantIdsOf(product),
    );
    const variants = (product.variants ?? []).map((variant: unknown) =>
      this.mapToVariantResponse(
        variant as Parameters<CatalogService['mapToVariantResponse']>[0],
        this.projectVariantImages(mediaByProduct.get(product.id), (variant as { id: string }).id),
        availability.get((variant as { id: string }).id) ?? null,
      ),
    );

    this.logger.debug(
      `Listed ${variants.length} variants for product: ${productId} in tenant: ${ctx.tenantId ?? 'public'}`,
    );

    return {
      data: variants,
      pagination: {
        page: 0,
        limit: variants.length,
        total: variants.length,
        totalPages: 1,
      },
    };
  }

  /**
   * Creates a new taxonomy node within the tenant.
   *
   * @param request - Validated taxonomy creation payload
   * @param ctx - Request context with tenant information
   * @returns The created taxonomy node
   *
   * @throws ConflictException - When label conflicts with sibling in parent
   * @throws BadRequestException - When request validation fails
   *
   * @remarks
   * - Supports hierarchical structure via optional parentId
   * - Labels must be unique within parent scope
   * - Metadata is extensible for navigation facets
   */
  async createTaxonomy(
    request: TaxonomyCreateRequest,
    ctx: RequestContext,
  ): Promise<TaxonomyResponse> {
    this.logger.debug(`Creating taxonomy: ${request.label} in tenant: ${ctx.tenantId!}`);

    const tenantId = this.requireTenantId(ctx);

    // Validate parent exists in tenant if specified
    if (request.parentId) {
      const parent = await this.catalogRepository.findTaxonomyById(request.parentId, tenantId);
      if (!parent) {
        throw new NotFoundException(
          `Parent taxonomy with ID '${request.parentId}' not found in tenant`,
        );
      }
    }

    // Check for platform taxonomy governance
    if (ctx.actor.kind !== 'platform' && request.isPlatformOwned) {
      throw new ForbiddenException('Only platform operators can create platform-owned taxonomy');
    }

    // Validate label uniqueness within parent scope
    const existingSibling = await this.catalogRepository.findTaxonomyByLabelAndParent(
      request.label,
      request.parentId,
      tenantId,
    );
    if (existingSibling) {
      throw new ConflictException(
        `Taxonomy with label '${request.label}' already exists in parent scope`,
      );
    }

    const taxonomy = await this.catalogRepository.createTaxonomy(request, ctx);

    this.logger.debug(`Taxonomy created: ${taxonomy.id} in tenant: ${ctx.tenantId!}`);

    return {
      id: taxonomy.id,
      parentId: taxonomy.parentId,
      label: taxonomy.label,
      metadata: taxonomy.metadata || {},
      isPlatformOwned: taxonomy.isPlatformOwned,
    };
  }

  /**
   * Updates an existing taxonomy node within the current tenant.
   *
   * @param taxonomyId - ULID of the taxonomy node to update
   * @param request - Validated taxonomy update payload
   * @param ctx - Request context with tenant information
   * @returns The updated taxonomy node
   *
   * @throws NotFoundException - When taxonomy not found or not in tenant
   * @throws ConflictException - When new label conflicts with sibling
   * @throws BadRequestException - When request validation fails
   *
   * @remarks
   * - Only provided fields are updated (partial update)
   * - Parent changes validated to prevent cycles
   * - Label changes validated for uniqueness within new parent scope
   */
  async updateTaxonomy(
    taxonomyId: string,
    request: TaxonomyUpdateRequest,
    ctx: RequestContext,
  ): Promise<TaxonomyResponse> {
    this.logger.debug(`Updating taxonomy: ${taxonomyId} in tenant: ${ctx.tenantId!}`);

    const tenantId = this.requireTenantId(ctx);
    const existingTaxonomy = await this.catalogRepository.findTaxonomyById(taxonomyId, tenantId);
    if (!existingTaxonomy) {
      throw new NotFoundException(`Taxonomy with ID '${taxonomyId}' not found in tenant`);
    }

    // Validate parent exists in tenant if being changed
    if (request.parentId !== undefined) {
      if (request.parentId) {
        const parent = await this.catalogRepository.findTaxonomyById(request.parentId, tenantId);
        if (!parent) {
          throw new NotFoundException(
            `Parent taxonomy with ID '${request.parentId}' not found in tenant`,
          );
        }

        // Validate no cycles (parent cannot be descendant of current node)
        if (await this.catalogRepository.isTaxonomyDescendant(request.parentId, taxonomyId, ctx)) {
          throw new BadRequestException(
            'Cannot set parent: would create a cycle in taxonomy hierarchy',
          );
        }
      }
    }

    // Check for platform taxonomy governance
    if (request.isPlatformOwned !== undefined) {
      if (ctx.actor.kind !== 'platform' && request.isPlatformOwned) {
        throw new ForbiddenException('Only platform operators can set platform-owned taxonomy');
      }

      // Check if trying to modify platform-owned taxonomy as non-platform operator
      if (ctx.actor.kind !== 'platform' && existingTaxonomy.isPlatformOwned) {
        throw new ForbiddenException('Only platform operators can modify platform-owned taxonomy');
      }
    } else if (existingTaxonomy.isPlatformOwned && ctx.actor.kind !== 'platform') {
      // Check if trying to modify platform-owned taxonomy as non-platform operator
      throw new ForbiddenException('Only platform operators can modify platform-owned taxonomy');
    }

    // Validate label uniqueness if label is being changed
    if (request.label && request.label !== existingTaxonomy.label) {
      const parentId =
        request.parentId !== undefined ? request.parentId : existingTaxonomy.parentId;
      const labelConflict = await this.catalogRepository.findTaxonomyByLabelAndParent(
        request.label,
        parentId,
        tenantId,
      );
      if (labelConflict && labelConflict.id !== taxonomyId) {
        throw new ConflictException(
          `Taxonomy with label '${request.label}' already exists in parent scope`,
        );
      }
    }

    const updatedTaxonomy = await this.catalogRepository.updateTaxonomy(taxonomyId, request, ctx);

    this.logger.debug(`Taxonomy updated: ${taxonomyId} in tenant: ${ctx.tenantId!}`);

    return {
      id: updatedTaxonomy.id,
      parentId: updatedTaxonomy.parentId,
      label: updatedTaxonomy.label,
      metadata: updatedTaxonomy.metadata || {},
      isPlatformOwned: updatedTaxonomy.isPlatformOwned,
    };
  }

  /**
   * Retrieves a single taxonomy node by ID within the current tenant.
   *
   * @param taxonomyId - ULID of the taxonomy node to retrieve
   * @param ctx - Request context with tenant information
   * @returns The taxonomy node
   *
   * @throws NotFoundException - When taxonomy not found or not in tenant
   *
   * @remarks
   * - Returns node with complete hierarchy information
   * - Includes metadata for navigation and faceting
   */
  async getTaxonomy(taxonomyId: string, ctx: RequestContext): Promise<TaxonomyResponse> {
    this.logger.debug(`Retrieving taxonomy: ${taxonomyId} for tenant: ${ctx.tenantId!}`);

    const tenantId = this.requireTenantId(ctx);
    const taxonomy = await this.catalogRepository.findTaxonomyById(taxonomyId, tenantId);
    if (!taxonomy) {
      throw new NotFoundException(`Taxonomy with ID '${taxonomyId}' not found in tenant`);
    }

    this.logger.debug(`Taxonomy retrieved: ${taxonomyId} for tenant: ${ctx.tenantId!}`);

    return {
      id: taxonomy.id,
      parentId: taxonomy.parentId,
      label: taxonomy.label,
      metadata: taxonomy.metadata || {},
      isPlatformOwned: taxonomy.isPlatformOwned,
    };
  }

  /**
   * Lists all taxonomy nodes within the current tenant.
   *
   * @param ctx - Request context with tenant information
   * @returns List of taxonomy nodes for the tenant
   *
   * @remarks
   * - Returns flat list of all nodes for tenant
   * - Client-side responsible for tree construction
   * - Results are tenant-scoped and RLS-enforced
   */
  async listTaxonomies(ctx: RequestContext): Promise<TaxonomyListResponse> {
    this.logger.debug(`Listing taxonomies for tenant: ${ctx.tenantId ?? 'public'}`);

    const taxonomies = await this.catalogRepository.listTaxonomies(ctx);

    this.logger.debug(`Listed ${taxonomies.length} taxonomies for tenant: ${ctx.tenantId!}`);

    return {
      taxonomies: taxonomies.map((taxonomy: TaxonomyEntity) => ({
        id: taxonomy.id,
        parentId: taxonomy.parentId,
        label: taxonomy.label,
        metadata: taxonomy.metadata || {},
        isPlatformOwned: taxonomy.isPlatformOwned === true,
      })),
      total: taxonomies.length,
    };
  }

  /**
   * Assigns a product to a taxonomy node for classification.
   *
   * @param productId - Product ID to assign
   * @param request - Validated classification assignment payload
   * @param ctx - Request context with tenant information
   * @returns The created assignment relationship
   *
   * @throws NotFoundException - When product or taxonomy not found
   * @throws ConflictException - When assignment already exists
   *
   * @remarks
   * - Supports multi-category classification
   * - Assignment is explicit and auditable
   */
  async assignProductToTaxonomy(
    productId: string,
    request: ClassificationAssignRequest,
    ctx: RequestContext,
  ): Promise<ClassificationAssignmentResponse> {
    this.logger.debug(
      `Assigning product ${productId} to taxonomy ${request.taxonomyId} in tenant: ${ctx.tenantId!}`,
    );

    const tenantId = this.requireTenantId(ctx);

    // Validate product exists in tenant
    const product = await this.catalogRepository.findById(productId, tenantId);
    if (!product) {
      throw new NotFoundException(`Product with ID '${productId}' not found in tenant`);
    }

    // Validate taxonomy exists (tenant or platform)
    const taxonomy = await this.catalogRepository.findTaxonomyById(request.taxonomyId, tenantId);
    if (!taxonomy) {
      throw new NotFoundException(`Taxonomy with ID '${request.taxonomyId}' not found`);
    }

    // Check if assignment already exists
    const existingAssignment = await this.catalogRepository.findClassificationAssignment(
      productId,
      request.taxonomyId,
      tenantId,
    );
    if (existingAssignment) {
      throw new ConflictException(
        `Product ${productId} is already assigned to taxonomy ${request.taxonomyId}`,
      );
    }

    const assignment = await this.catalogRepository.createClassificationAssignment(
      {
        productId,
        taxonomyId: request.taxonomyId,
        reason: request.reason,
      },
      ctx,
    );

    this.logger.debug(
      `Classification assignment created: ${productId}/${request.taxonomyId} in tenant: ${ctx.tenantId!}`,
    );

    return assignment;
  }

  /**
   * Unassigns a product from a taxonomy node.
   *
   * @param productId - Product ID to unassign
   * @param taxonomyId - Taxonomy node ID to unassign from
   * @param ctx - Request context with tenant information
   * @returns Confirmation of successful unassignment
   *
   * @throws NotFoundException - When assignment not found
   *
   * @remarks
   * - Historical audit trail preserved
   * - Cannot undo assignments affecting historical orders
   */
  async unassignProductFromTaxonomy(
    productId: string,
    taxonomyId: string,
    ctx: RequestContext,
    reason?: string,
  ): Promise<string> {
    this.logger.debug(
      `Unassigning product ${productId} from taxonomy ${taxonomyId} in tenant: ${ctx.tenantId!}`,
    );

    const tenantId = this.requireTenantId(ctx);

    // Check if assignment exists
    const assignment = await this.catalogRepository.findClassificationAssignment(
      productId,
      taxonomyId,
      tenantId,
    );
    if (!assignment) {
      throw new NotFoundException(
        `Classification assignment not found for product ${productId} and taxonomy ${taxonomyId}`,
      );
    }

    const auditReference = await this.catalogRepository.deleteClassificationAssignment(
      productId,
      taxonomyId,
      ctx,
      reason,
    );

    this.logger.debug(
      `Classification assignment removed: product ${productId} from taxonomy ${taxonomyId} in tenant: ${ctx.tenantId!}`,
    );
    return auditReference;
  }

  /**
   * Lists all taxonomy assignments for a product.
   *
   * @param productId - Product ID to list classifications for
   * @param ctx - Request context with tenant information
   * @returns List of classification assignments with taxonomy details
   *
   * @throws NotFoundException - When product not found
   *
   * @remarks
   * - Returns all taxonomy assignments for navigation
   * - Includes taxonomy node details for client-side tree construction
   */
  async listProductClassifications(
    productId: string,
    ctx: RequestContext,
  ): Promise<ClassificationListResponse> {
    this.logger.debug(
      `Listing classifications for product ${productId} in tenant: ${ctx.tenantId!}`,
    );

    const tenantId = this.requireTenantId(ctx);

    // Validate product exists in tenant
    const product = await this.catalogRepository.findById(productId, tenantId);
    if (!product) {
      throw new NotFoundException(`Product with ID '${productId}' not found in tenant`);
    }

    const assignments = await this.catalogRepository.listClassificationAssignments(productId, ctx);

    this.logger.debug(
      `Listed ${assignments.length} classifications for product ${productId} in tenant: ${ctx.tenantId!}`,
    );

    return {
      assignments: assignments.map((assignment: any) => ({
        productId: assignment.productId,
        taxonomyId: assignment.taxonomyId,
        tenantId: assignment.tenantId,
        assignedAt: assignment.createdAt.toISOString(),
        assignedBy: null,
      })),
      total: assignments.length,
    };
  }

  /**
   * Bulk assigns multiple products to taxonomy nodes.
   *
   * @param request - Validated bulk classification assignment payload
   * @param ctx - Request context with tenant information
   * @returns Results of bulk assignment operation
   *
   * @remarks
   * - All operations in single request are atomic
   * - Enables partial success handling
   * - Used for bulk import or reclassification operations
   */
  async bulkAssignProductsToTaxonomy(
    request: ClassificationBulkAssignRequest,
    ctx: RequestContext,
  ): Promise<ClassificationBulkAssignResponse> {
    this.logger.debug(
      `Bulk assigning ${request.assignments.length} classifications in tenant: ${ctx.tenantId!}`,
    );

    const tenantId = this.requireTenantId(ctx);
    const results = [];

    for (const assignmentRequest of request.assignments) {
      try {
        const assignment = await this.assignProductToTaxonomy(
          assignmentRequest.productId,
          assignmentRequest,
          ctx,
        );
        results.push({
          request: assignmentRequest,
          success: true,
          assignment,
        });
      } catch (error) {
        results.push({
          request: assignmentRequest,
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }

    const totalSucceeded = results.filter((r) => r.success).length;
    const totalFailed = results.length - totalSucceeded;

    this.logger.debug(
      `Bulk assignment completed: ${totalSucceeded}/${results.length} successful in tenant: ${ctx.tenantId!}`,
    );

    return {
      results,
      totalProcessed: results.length,
      totalSucceeded,
      totalFailed,
    };
  }

  /**
   * Soft deletes a taxonomy node (marks as deleted but preserves data).
   *
   * @param taxonomyId - Taxonomy node ID to soft delete
   * @param ctx - Request context with tenant information
   * @returns The soft-deleted taxonomy node
   *
   * @throws NotFoundException - When taxonomy not found
   *
   * @remarks
   * - Preserves historical audit trail
   * - Prevents new assignments to deleted taxonomy
   * - Existing assignments remain for historical orders
   */
  async softDeleteTaxonomy(taxonomyId: string, ctx: RequestContext): Promise<TaxonomyResponse> {
    this.logger.debug(`Soft deleting taxonomy: ${taxonomyId} in tenant: ${ctx.tenantId!}`);

    const tenantId = this.requireTenantId(ctx);

    // Validate taxonomy exists in tenant
    const taxonomy = await this.catalogRepository.findTaxonomyById(taxonomyId, tenantId);
    if (!taxonomy) {
      throw new NotFoundException(`Taxonomy with ID '${taxonomyId}' not found in tenant`);
    }

    const softDeletedTaxonomy = await this.catalogRepository.softDeleteTaxonomy(taxonomyId, ctx);

    this.logger.debug(`Taxonomy soft deleted: ${taxonomyId} in tenant: ${ctx.tenantId!}`);

    return softDeletedTaxonomy;
  }

  /**
   * Hard deletes a taxonomy node (permanently removes data).
   *
   * @param taxonomyId - Taxonomy node ID to hard delete
   * @param ctx - Request context with tenant information
   * @returns Confirmation of hard deletion
   *
   * @throws NotFoundException - When taxonomy not found
   * @throws ForbiddenException - When actor lacks platform permissions
   *
   * @remarks
   * - Requires elevated permissions (platform operators only)
   * - Removes all associated data including assignments
   * - Cannot be undone
   */
  async hardDeleteTaxonomy(taxonomyId: string, ctx: RequestContext): Promise<void> {
    this.logger.debug(`Hard deleting taxonomy: ${taxonomyId} in tenant: ${ctx.tenantId!}`);

    const tenantId = this.requireTenantId(ctx);

    // Check for platform permissions
    if (ctx.actor.kind !== 'platform') {
      throw new ForbiddenException('Hard delete requires platform operator permissions');
    }

    // Validate taxonomy exists in tenant
    const taxonomy = await this.catalogRepository.findTaxonomyById(taxonomyId, tenantId);
    if (!taxonomy) {
      throw new NotFoundException(`Taxonomy with ID '${taxonomyId}' not found in tenant`);
    }

    await this.catalogRepository.hardDeleteTaxonomy(taxonomyId, ctx);

    this.logger.debug(`Taxonomy hard deleted: ${taxonomyId} in tenant: ${ctx.tenantId!}`);
  }

  /**
   * Soft deletes a variant (marks as deleted but preserves data).
   *
   * @param variantId - Variant ID to soft delete
   * @param ctx - Request context with tenant information
   * @returns The soft-deleted variant
   *
   * @throws NotFoundException - When variant not found
   *
   * @remarks
   * - Preserves historical order data
   * - Prevents new orders with deleted variant
   * - Inventory tracking preserved
   */
  async softDeleteVariant(variantId: string, ctx: RequestContext): Promise<any> {
    this.logger.debug(`Soft deleting variant: ${variantId} in tenant: ${ctx.tenantId!}`);

    const tenantId = this.requireTenantId(ctx);

    // Validate variant exists in tenant
    const variant = await this.catalogRepository.findVariantById(variantId, tenantId);
    if (!variant) {
      throw new NotFoundException(`Variant with ID '${variantId}' not found in tenant`);
    }

    const softDeletedVariant = await this.catalogRepository.softDeleteVariant(variantId, ctx);

    this.logger.debug(`Variant soft deleted: ${variantId} in tenant: ${ctx.tenantId!}`);

    return softDeletedVariant;
  }

  /**
   * Hard deletes a variant (permanently removes data).
   *
   * @param variantId - Variant ID to hard delete
   * @param ctx - Request context with tenant information
   * @returns Confirmation of hard deletion
   *
   * @throws NotFoundException - When variant not found
   * @throws ForbiddenException - When actor lacks platform permissions
   *
   * @remarks
   * - Requires elevated permissions (platform operators only)
   * - Removes all associated data including inventory
   * - Cannot be undone
   */
  async hardDeleteVariant(variantId: string, ctx: RequestContext): Promise<void> {
    this.logger.debug(`Hard deleting variant: ${variantId} in tenant: ${ctx.tenantId!}`);

    const tenantId = this.requireTenantId(ctx);

    // Check for platform permissions
    if (ctx.actor.kind !== 'platform') {
      throw new ForbiddenException('Hard delete requires platform operator permissions');
    }

    // Validate variant exists in tenant
    const variant = await this.catalogRepository.findVariantById(variantId, tenantId);
    if (!variant) {
      throw new NotFoundException(`Variant with ID '${variantId}' not found in tenant`);
    }

    await this.catalogRepository.hardDeleteVariant(variantId, ctx);

    this.logger.debug(`Variant hard deleted: ${variantId} in tenant: ${ctx.tenantId!}`);
  }
}

/**
 * Normalizes the flat HTTP `ids` batch filter into a bounded deduplicated list.
 *
 * @remarks
 * Accepts comma-separated single params or repeated params, drops empty
 * segments, and caps the result at 50 entries — over-long identity segments
 * are rejected by the caller-visible bound rather than silently truncated.
 */
function normalizeProductIdsFilter(raw: string | string[] | undefined): string[] | undefined {
  if (!raw) return undefined;
  const parts = (Array.isArray(raw) ? raw : [raw])
    .flatMap((entry) => entry.split(','))
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (parts.length === 0) return undefined;
  for (const part of parts) {
    if (part.length > 64) throw new BadRequestException('Product id filter entries are too long');
  }
  const deduped = [...new Set(parts)];
  if (deduped.length > 50) {
    throw new BadRequestException('At most 50 product ids are allowed per lookup');
  }
  return deduped;
}

/**
 * Derives taxonomy assignments from the included join relation.
 *
 * @remarks The Product model carries no scalar taxonomyIds column; the
 * assignments live in the ProductTaxonomy join rows included by the read
 * queries. Falls back to a pre-projected taxonomyIds field when a caller
 * already shaped one.
 */
function deriveTaxonomyIds(product: {
  taxonomyIds?: string[];
  taxonomy?: Array<{ taxonomyId: string }>;
}): string[] {
  if (Array.isArray(product.taxonomy)) {
    return product.taxonomy.map((entry) => entry.taxonomyId);
  }
  return product.taxonomyIds ?? [];
}
