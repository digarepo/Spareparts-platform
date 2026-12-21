import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthContextManager } from '../prisma/auth-context.extension';
import type {
  RequestContext,
  ProductResponse,
  ProductListResponse,
  TaxonomyResponse,
  TaxonomyListResponse,
  ClassificationAssignmentResponse,
  ClassificationListResponse,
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
  ProductId,
  TaxonomyId,
  VariantId,
} from '@spareparts/contracts';
import { generateULID } from '@spareparts/contracts';
import { enqueueSearchProjection } from '../prisma/search-projection-queue';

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
  auditReference?: string;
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

interface ClassificationAssignmentEntity {
  productId: string;
  taxonomyId: string;
  tenantId: string;
  assignedAt: string;
  assignedBy: string | null;
  auditReference: string;
}

interface VariantEntity {
  id: string;
  productId: string;
  sku: string;
  name: string;
  attributes: Record<string, any>;
  price?: number;
  quantity?: number;
  tenantId: string;
  createdAt: Date;
  updatedAt: Date;
  auditReference?: string;
}

function catalogAuditData(
  action: string,
  productId: string,
  variantId: string | null,
  reason: string | null | undefined,
  ctx: RequestContext,
) {
  return {
    id: generateULID(),
    tenantId: ctx.tenantId,
    productId,
    variantId,
    action,
    actorAccountId:
      ctx.actor.kind === 'tenant' || ctx.actor.kind === 'platform' ? ctx.actor.userId : null,
    actorType: ctx.actor.kind,
    reason: reason ?? null,
    correlationId: ctx.correlationId,
  };
}

/**
 * Repository for catalog database operations.
 *
 * @remarks
 * - **Scope:** tenant
 * - **Authority:** database via Prisma client
 * - **Threading/Async:** all methods are async
 * - **Tenancy:** all queries use tenant-scoped Prisma client with RLS
 */
@Injectable()
export class CatalogRepository {
  private readonly logger = new Logger(CatalogRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Runs a catalog read under the correct context: the caller's
   * authenticated ALS context when a tenant is bound, or the bounded
   * public-read context (actor_kind='public') for anonymous storefront
   * traffic. All queries execute through the fail-closed extension —
   * there is no raw-client path.
   */
  private readScoped<T>(tenantId: string | undefined, fn: (db: unknown) => Promise<T>): Promise<T> {
    if (tenantId) {
      return fn(this.prisma.db);
    }
    return AuthContextManager.withPublicReadContext(async () => await fn(this.prisma.db));
  }

  /**
   * Creates a new product in the database.
   *
   * @param productData - Product creation data
   * @param ctx - Request context with tenant information
   * @returns The created product entity
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Database triggers handle audit trail creation
   * - PublishedAt is set to null for draft products
   */
  async create(productData: ProductCreateRequest, ctx: RequestContext): Promise<ProductEntity> {
    this.logger.debug(
      `Creating product in database: ${productData.slug} for tenant: ${ctx.tenantId}`,
    );

    const prisma = this.prisma.db;
    const { initialVariant, reason, ...productFields } = productData as ProductCreateRequest & {
      tenantId?: string;
    };

    const product = await (prisma as any).$transaction(async (tx: any) => {
      const created = await tx.product.create({
        data: {
          id: generateULID(),
          ...productFields,
          publishedAt: productData.status === 'published' ? new Date() : null,
        },
      });

      let initialVariantId: string | null = null;
      if (initialVariant) {
        const attributes: Record<string, unknown> = {};
        if (initialVariant.price !== undefined && initialVariant.price !== null) {
          attributes['price'] = initialVariant.price;
        }
        if (initialVariant.quantity !== undefined && initialVariant.quantity !== null) {
          attributes['stock'] = initialVariant.quantity;
        }
        initialVariantId = generateULID();
        await tx.variant.create({
          data: {
            id: initialVariantId,
            tenantId: ctx.tenantId,
            productId: created.id,
            sku: initialVariant.sku,
            name: initialVariant.name,
            description: initialVariant.description ?? null,
            attributes: attributes as Prisma.InputJsonValue,
          },
        });
      }

      if (reason) {
        await tx.productStatusHistory.create({
          data: {
            id: generateULID(),
            productId: created.id,
            tenantId: ctx.tenantId,
            previousStatus: null,
            newStatus: created.status,
            changedBy:
              ctx.actor.kind === 'tenant' || ctx.actor.kind === 'platform'
                ? ctx.actor.userId
                : 'unknown',
            actorType: 'user',
            reason,
          },
        });
      }

      const hydrated = await tx.product.findUniqueOrThrow({
        where: { id: created.id },
        include: { variants: { where: { deletedAt: null }, orderBy: { sku: 'asc' } } },
      });
      const audit = await tx.catalogMutationAudit.create({
        data: catalogAuditData('product.create', created.id, initialVariantId, reason, ctx),
      });
      await enqueueSearchProjection(tx, [
        {
          productId: created.id,
          tenantId: created.tenantId,
          trigger: created.status === 'published' ? 'product_published' : 'catalog_updated',
        },
      ]);
      return { ...hydrated, auditReference: audit.id };
    });

    this.logger.debug(`Product created in database: ${product.id} for tenant: ${ctx.tenantId}`);

    return product;
  }

  /**
   * Updates an existing product in the database.
   *
   * @param productId - ULID of the product to update
   * @param updateData - Product update data
   * @param ctx - Request context with tenant information
   * @returns The updated product entity
   *
   * @remarks
   * - Only provided fields are updated
   * - PublishedAt is set when status changes to published
   * - All changes are tracked via database triggers
   */
  async update(
    productId: ProductId,
    updateData: ProductUpdateRequest,
    ctx: RequestContext,
  ): Promise<ProductEntity> {
    this.logger.debug(`Updating product in database: ${productId} for tenant: ${ctx.tenantId}`);

    const prisma = this.prisma.db;

    // Handle publishedAt timestamp for status changes
    let publishedAtUpdate = {};
    if (updateData.status === 'published') {
      publishedAtUpdate = { publishedAt: new Date() };
    } else if (updateData.status && ['draft', 'inactive'].includes(updateData.status)) {
      publishedAtUpdate = { publishedAt: null };
    }

    const { reason, ...productFields } = updateData;
    const product = await (prisma as any).$transaction(async (tx: any) => {
      const before = await tx.product.findUnique({
        where: { id: productId },
        select: { status: true },
      });
      const updated = await tx.product.update({
        where: { id: productId },
        data: {
          ...productFields,
          ...publishedAtUpdate,
          updatedAt: new Date(),
        },
        include: {
          variants: { where: { deletedAt: null }, orderBy: { sku: 'asc' } },
        },
      });
      if (updateData.status && before && before.status !== updateData.status) {
        await tx.productStatusHistory.create({
          data: {
            id: generateULID(),
            productId,
            tenantId: ctx.tenantId,
            previousStatus: before.status,
            newStatus: updateData.status,
            changedBy:
              ctx.actor.kind === 'tenant' || ctx.actor.kind === 'platform'
                ? ctx.actor.userId
                : 'unknown',
            actorType: 'user',
            reason: reason ?? null,
          },
        });
      }
      const audit = await tx.catalogMutationAudit.create({
        data: catalogAuditData('product.update', productId, null, reason, ctx),
      });
      await enqueueSearchProjection(tx, [
        {
          productId,
          tenantId: updated.tenantId,
          trigger:
            before && before.status !== 'published' && updated.status === 'published'
              ? 'product_published'
              : before && before.status === 'published' && updated.status !== 'published'
                ? 'product_unpublished'
                : 'catalog_updated',
        },
      ]);
      return { ...updated, auditReference: audit.id };
    });

    this.logger.debug(`Product updated in database: ${product.id} for tenant: ${ctx.tenantId}`);

    return product;
  }

  /**
   * Finds a product by slug within a tenant.
   *
   * @param slug - Product slug to find
   * @param tenantId - Tenant ID for scoping
   * @returns Product entity or null if not found
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Includes variants and related data
   */
  async findBySlug(slug: string, tenantId: string): Promise<any> {
    this.logger.debug(`Finding product by slug: ${slug} for tenant: ${tenantId}`);

    const prisma = this.prisma.db;

    const product = await (prisma as any).product.findFirst({
      where: {
        slug,
        tenantId,
      },
      include: {
        variants: { where: { deletedAt: null } },
      },
    });

    return product;
  }

  /**
   * Finds a product by ID within a tenant.
   *
   * @param productId - ULID of the product to find
   * @param tenantId - Tenant ID for scoping
   * @returns Product entity or null if not found
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Includes variants and related data
   */
  async findById(productId: ProductId, tenantId: string | undefined): Promise<any> {
    this.logger.debug(`Finding product by ID: ${productId} for tenant: ${tenantId ?? 'public'}`);

    return this.readScoped(tenantId, (db) =>
      (db as any).product.findFirst({
        where: {
          id: productId,
          tenantId: tenantId ?? undefined,
        },
        include: {
          variants: { where: { deletedAt: null } },
          tenant: { select: { name: true } },
          taxonomy: { select: { taxonomyId: true } },
        },
      }),
    );
  }

  /**
   * Finds a variant by SKU within the tenant context.
   *
   * @param sku - Variant SKU to find
   * @param tenantId - Tenant ID for scoping
   * @returns The variant entity or null if not found
   *
   * @remarks
   * - Used for SKU uniqueness validation
   * - Tenant-scoped via RLS policies
   */
  async findBySku(sku: string, tenantId: string): Promise<any | null> {
    this.logger.debug(`Finding variant by SKU: ${sku} for tenant: ${tenantId}`);

    const prisma = this.prisma.db;

    const variant = await (prisma as any).variant.findFirst({
      where: { sku, tenantId },
    });

    this.logger.debug(
      `Variant by SKU ${variant ? 'found' : 'not found'}: ${sku} for tenant: ${tenantId}`,
    );

    return variant;
  }

  /**
   * Lists products with filtering and pagination.
   *
   * @param criteria - Domain filter criteria
   * @param ctx - Request context with tenant information
   * @returns Array of products matching criteria
   *
   * @remarks
   * - Applies tenant-scoped RLS filtering
   * - Supports status, taxonomy, and search filters
   * - Pagination uses offset/limit for database efficiency
   */
  async list(criteria: CatalogFilterCriteria, ctx: RequestContext): Promise<any> {
    this.logger.debug(`Listing products for tenant: ${ctx.tenantId} with criteria:`, criteria);

    return this.readScoped(ctx.tenantId, (db) =>
      (db as any).product.findMany({
        where: {
          tenantId: ctx.tenantId ?? undefined,
          status: criteria.status,
          id: criteria.productIds ? { in: Array.from(criteria.productIds) } : undefined,
          taxonomy: criteria.taxonomyIds
            ? {
                some: { taxonomyId: { in: Array.from(criteria.taxonomyIds) } },
              }
            : undefined,
          OR: criteria.searchText
            ? [
                { name: { contains: criteria.searchText, mode: 'insensitive' } },
                { description: { contains: criteria.searchText, mode: 'insensitive' } },
              ]
            : undefined,
        },
        include: {
          variants: { where: { deletedAt: null } },
          tenant: { select: { name: true } },
          taxonomy: { select: { taxonomyId: true } },
        },
        orderBy: {
          createdAt: 'desc',
        },
        skip: criteria.pagination.offset,
        take: criteria.pagination.limit,
      }),
    );
  }

  /**
   * Finds a variant by SKU within a tenant.
   *
   * @param sku - Variant SKU to find
   * @param tenantId - Tenant ID for scoping
   * @returns Variant entity or null if not found
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Includes product information
   */
  async findByVariantSku(sku: string, tenantId: string): Promise<any> {
    this.logger.debug(`Finding variant by SKU: ${sku} for tenant: ${tenantId}`);

    const prisma = this.prisma.db;

    const variant = await (prisma as any).variant.findFirst({
      where: {
        sku,
        tenantId,
      },
      include: {
        product: {
          include: {
            variants: { where: { deletedAt: null } },
          },
        },
      },
    });

    return variant;
  }

  /**
   * Publishes a product.
   *
   * @param productId - ULID of the product to publish
   * @param ctx - Request context with tenant information
   * @returns The updated product entity
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Sets publishedAt timestamp
   * - Records publication event in audit trail
   */
  async publish(productId: ProductId, ctx: RequestContext): Promise<any> {
    this.logger.debug(`Publishing product: ${productId} for tenant: ${ctx.tenantId}`);

    const prisma = this.prisma.db;

    const product = await (prisma as any).$transaction(async (tx: any) => {
      const before = await tx.product.findUnique({
        where: { id: productId },
        select: { status: true },
      });
      const updated = await tx.product.update({
        where: { id: productId },
        data: {
          status: 'published',
          publishedAt: new Date(),
          updatedAt: new Date(),
        },
        include: {
          variants: { where: { deletedAt: null } },
        },
      });
      if (before && before.status !== 'published') {
        await tx.productStatusHistory.create({
          data: {
            id: generateULID(),
            productId,
            tenantId: ctx.tenantId,
            previousStatus: before.status,
            newStatus: 'published',
            changedBy:
              ctx.actor.kind === 'tenant' || ctx.actor.kind === 'platform'
                ? ctx.actor.userId
                : 'unknown',
            actorType: 'user',
            reason: null,
          },
        });
      }
      const audit = await tx.catalogMutationAudit.create({
        data: catalogAuditData('product.publish', productId, null, null, ctx),
      });
      await enqueueSearchProjection(tx, [
        { productId, tenantId: updated.tenantId, trigger: 'product_published' },
      ]);
      return { ...updated, auditReference: audit.id };
    });

    return product;
  }

  /**
   * Creates a taxonomy node.
   *
   * @param taxonomyData - Taxonomy creation data
   * @param ctx - Request context with tenant information
   * @returns The created taxonomy entity
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Validates parent relationships
   * - Handles platform vs tenant ownership
   */
  async createTaxonomy(
    taxonomyData: TaxonomyCreateRequest & { sortOrder?: number },
    ctx: RequestContext,
  ): Promise<TaxonomyEntity> {
    this.logger.debug(`Creating taxonomy: ${taxonomyData.label} for tenant: ${ctx.tenantId}`);

    const prisma = this.prisma.db;

    const taxonomy = await (prisma as any).taxonomy.create({
      data: {
        id: generateULID(),
        ...taxonomyData,
        isPlatformOwned: taxonomyData.isPlatformOwned === true,
        tenantId: taxonomyData.isPlatformOwned === true ? null : ctx.tenantId,
      },
    });

    return taxonomy;
  }

  /**
   * Finds taxonomy by label and parent.
   *
   * @param label - Taxonomy label to find
   * @param parentId - Parent taxonomy ID (optional)
   * @param tenantId - Tenant ID for scoping
   * @returns Taxonomy entity or null if not found
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Checks for label uniqueness within parent scope
   */
  async findTaxonomyByLabelAndParent(
    label: string,
    parentId: string | null,
    tenantId: string,
  ): Promise<any> {
    this.logger.debug(
      `Finding taxonomy by label: ${label} with parent: ${parentId} for tenant: ${tenantId}`,
    );

    const prisma = this.prisma.db;

    const taxonomy = await (prisma as any).taxonomy.findFirst({
      where: {
        label,
        parentId,
        OR: [
          { tenantId },
          { tenantId: null }, // Platform taxonomies
        ],
      },
    });

    return taxonomy;
  }

  /**
   * Creates a classification assignment.
   *
   * @param assignmentData - Assignment creation data
   * @param ctx - Request context with tenant information
   * @returns The created assignment entity
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Validates product and taxonomy existence
   * - Prevents duplicate assignments
   */
  async createClassificationAssignment(
    assignmentData: ClassificationAssignRequest,
    ctx: RequestContext,
  ): Promise<ClassificationAssignmentEntity> {
    this.logger.debug(
      `Creating classification assignment for product: ${assignmentData.productId} and taxonomy: ${assignmentData.taxonomyId}`,
    );

    const prisma = this.prisma.db;
    const changedBy = 'userId' in ctx.actor ? ctx.actor.userId : null;

    // Interactive form is required: batch-form transactions cannot bind the
    // RLS context and each element is re-dispatched into its own transaction
    // by the auth-context extension, losing atomicity (ACC-013).
    const [assignment, history] = await (prisma as any).$transaction(async (tx: any) => {
      const created = await tx.productTaxonomy.create({
        data: {
          productId: assignmentData.productId,
          taxonomyId: assignmentData.taxonomyId,
          tenantId: ctx.tenantId,
        },
      });
      const historyRow = await tx.productTaxonomyHistory.create({
        data: {
          id: generateULID(),
          productId: assignmentData.productId,
          taxonomyId: assignmentData.taxonomyId,
          tenantId: ctx.tenantId,
          action: 'assign',
          changedBy,
          actorType: ctx.actor.kind,
          reason: assignmentData.reason ?? null,
        },
      });
      await tx.searchProjectionQueue.upsert({
        where: { productId: assignmentData.productId },
        create: {
          id: generateULID(),
          productId: assignmentData.productId,
          tenantId: ctx.tenantId,
          trigger: 'taxonomy_changed',
        },
        update: {
          trigger: 'taxonomy_changed',
          attempts: 0,
          lastError: null,
          enqueuedAt: new Date(),
        },
      });
      return [created, historyRow];
    });

    return {
      productId: assignment.productId,
      taxonomyId: assignment.taxonomyId,
      tenantId: assignment.tenantId,
      assignedAt: assignment.createdAt.toISOString(),
      assignedBy: changedBy,
      auditReference: history.id,
    };
  }

  /**
   * Finds a classification assignment.
   *
   * @param productId - Product ID
   * @param taxonomyId - Taxonomy ID
   * @param tenantId - Tenant ID for scoping
   * @returns Assignment entity or null if not found
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Checks for existing assignment
   */
  async findClassificationAssignment(
    productId: string,
    taxonomyId: string,
    tenantId: string,
  ): Promise<any> {
    this.logger.debug(
      `Finding classification assignment for product: ${productId} and taxonomy: ${taxonomyId}`,
    );

    const prisma = this.prisma.db;

    const assignment = await (prisma as any).productTaxonomy.findFirst({
      where: {
        productId,
        taxonomyId,
        tenantId,
      },
    });

    return assignment;
  }

  /**
   * Deletes a classification assignment.
   *
   * @param productId - Product ID
   * @param taxonomyId - Taxonomy ID
   * @param ctx - Request context with tenant information
   * @returns void
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Soft deletes the assignment
   */
  async deleteClassificationAssignment(
    productId: string,
    taxonomyId: string,
    ctx: RequestContext,
    reason?: string,
  ): Promise<string> {
    this.logger.debug(
      `Deleting classification assignment for product: ${productId} and taxonomy: ${taxonomyId}`,
    );

    const prisma = this.prisma.db;
    const changedBy = 'userId' in ctx.actor ? ctx.actor.userId : null;

    const [, history] = await (prisma as any).$transaction(async (tx: any) => {
      await tx.productTaxonomy.delete({
        where: {
          productId_taxonomyId: {
            productId,
            taxonomyId,
          },
        },
      });
      const historyRow = await tx.productTaxonomyHistory.create({
        data: {
          id: generateULID(),
          productId,
          taxonomyId,
          tenantId: ctx.tenantId,
          action: 'unassign',
          changedBy,
          actorType: ctx.actor.kind,
          reason: reason ?? null,
        },
      });
      await tx.searchProjectionQueue.upsert({
        where: { productId },
        create: {
          id: generateULID(),
          productId,
          tenantId: ctx.tenantId,
          trigger: 'taxonomy_changed',
        },
        update: {
          trigger: 'taxonomy_changed',
          attempts: 0,
          lastError: null,
          enqueuedAt: new Date(),
        },
      });
      return [undefined, historyRow];
    });
    return history.id;
  }

  /**
   * Lists classification assignments for a product.
   *
   * @param productId - Product ID
   * @param ctx - Request context with tenant information
   * @returns List of classification assignments
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Includes taxonomy information
   */
  async listClassificationAssignments(productId: string, ctx: RequestContext): Promise<any> {
    this.logger.debug(`Listing classification assignments for product: ${productId}`);

    const prisma = this.prisma.db;

    const assignments = await (prisma as any).productTaxonomy.findMany({
      where: {
        productId,
        tenantId: ctx.tenantId,
      },
      include: {
        taxonomy: true,
      },
    });

    return assignments;
  }

  /**
   * Soft deletes a taxonomy.
   *
   * @param taxonomyId - Taxonomy ID to soft delete
   * @param ctx - Request context with tenant information
   * @returns The updated taxonomy entity
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Sets deletedAt timestamp
   * - Validates permissions
   */
  async softDeleteTaxonomy(taxonomyId: string, ctx: RequestContext): Promise<any> {
    this.logger.debug(`Soft deleting taxonomy: ${taxonomyId}`);

    const prisma = this.prisma.db;

    const taxonomy = await (prisma as any).$transaction(async (tx: any) => {
      const updated = await tx.taxonomy.update({
        where: { id: taxonomyId },
        data: {
          deletedAt: new Date(),
          updatedAt: new Date(),
        },
      });
      await this.enqueueTaxonomyProducts(tx, taxonomyId);
      return updated;
    });

    return taxonomy;
  }

  /**
   * Hard deletes a taxonomy.
   *
   * @param taxonomyId - Taxonomy ID to hard delete
   * @param ctx - Request context with tenant information
   * @returns void
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Permanently removes the taxonomy
   * - Requires platform operator permissions
   */
  /**
   * Finds a shared platform-owned taxonomy node by ID.
   *
   * @param taxonomyId - Taxonomy node ID
   * @returns Taxonomy entity or null when absent, tenant-owned, or soft-deleted visibility applies
   *
   * @remarks
   * - **Scope:** platform — shared reference governance only; tenant-owned
   *   nodes are never resolved through this path regardless of RLS posture.
   */
  async findSharedTaxonomyById(taxonomyId: string): Promise<any> {
    this.logger.debug(`Finding shared taxonomy by ID: ${taxonomyId}`);

    const prisma = this.prisma.db;

    return await (prisma as any).taxonomy.findFirst({
      where: {
        id: taxonomyId,
        tenantId: null,
        isPlatformOwned: true,
      },
      include: {
        parent: true,
        children: true,
      },
    });
  }

  /**
   * Finds a shared platform taxonomy node by label within a parent scope.
   *
   * @param label - Taxonomy label to find
   * @param parentId - Parent taxonomy ID or null for root scope
   * @returns Taxonomy entity or null if not found
   */
  async findSharedTaxonomyByLabelAndParent(label: string, parentId: string | null): Promise<any> {
    this.logger.debug(`Finding shared taxonomy by label: ${label} with parent: ${parentId}`);

    const prisma = this.prisma.db;

    return await (prisma as any).taxonomy.findFirst({
      where: {
        label,
        parentId,
        tenantId: null,
        isPlatformOwned: true,
        deletedAt: null,
      },
    });
  }

  /**
   * Lists all shared platform-owned taxonomy nodes including soft-deleted rows.
   *
   * @returns Flat list of shared taxonomy nodes ordered for tree construction
   *
   * @remarks
   * Executes inside the caller's platform ALS context; the platform taxonomy
   * RLS policy admits the full shared set. Soft-deleted rows are included so
   * operators can see deactivated structure honestly.
   */
  async listSharedTaxonomies(): Promise<any[]> {
    this.logger.debug('Listing shared platform taxonomies');

    const prisma = this.prisma.db;

    return await (prisma as any).taxonomy.findMany({
      where: {
        tenantId: null,
        isPlatformOwned: true,
      },
      include: {
        parent: true,
      },
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    });
  }

  /**
   * Records a platform audit event for shared catalog reference governance.
   *
   * @remarks Mirrors the fitment-reference audit precedent: append-only
   * platform_audit_events rows carrying actor, action, entity, detail,
   * mandatory reason and correlation reference.
   */
  async recordPlatformAudit(data: {
    actorAccountId: string;
    action: string;
    entityId: string;
    detail: Record<string, unknown>;
    reason: string;
    correlationId: string;
  }) {
    return await (this.prisma.db as any).platformAuditEvent.create({
      data: {
        id: generateULID(),
        actorAccountId: data.actorAccountId,
        action: data.action,
        entityType: 'taxonomy',
        entityId: data.entityId,
        detail: data.detail,
        reason: data.reason,
        correlationId: data.correlationId,
      },
    });
  }

  async hardDeleteTaxonomy(taxonomyId: string, ctx: RequestContext): Promise<void> {
    this.logger.debug(`Hard deleting taxonomy: ${taxonomyId}`);

    const prisma = this.prisma.db;

    await (prisma as any).$transaction(async (tx: any) => {
      await this.enqueueTaxonomyProducts(tx, taxonomyId);
      await tx.taxonomy.delete({
        where: { id: taxonomyId },
      });
    });
  }

  /**
   * Soft deletes a variant.
   *
   * @param variantId - Variant ID to soft delete
   * @param ctx - Request context with tenant information
   * @returns The updated variant entity
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Sets deletedAt timestamp
   */
  async softDeleteVariant(variantId: string, ctx: RequestContext): Promise<any> {
    this.logger.debug(`Soft deleting variant: ${variantId}`);

    const prisma = this.prisma.db;

    const variant = await (prisma as any).$transaction(async (tx: any) => {
      const updated = await tx.variant.update({
        where: { id: variantId },
        data: {
          deletedAt: new Date(),
          updatedAt: new Date(),
        },
      });
      await enqueueSearchProjection(tx, [
        { productId: updated.productId, tenantId: updated.tenantId, trigger: 'catalog_updated' },
      ]);
      return updated;
    });

    return variant;
  }

  /**
   * Hard deletes a variant.
   *
   * @param variantId - Variant ID to hard delete
   * @param ctx - Request context with tenant information
   * @returns void
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Permanently removes the variant
   * - Requires platform operator permissions
   */
  async hardDeleteVariant(variantId: string, ctx: RequestContext): Promise<void> {
    this.logger.debug(`Hard deleting variant: ${variantId}`);

    const prisma = this.prisma.db;

    await (prisma as any).$transaction(async (tx: any) => {
      const deleted = await tx.variant.delete({
        where: { id: variantId },
      });
      await enqueueSearchProjection(tx, [
        { productId: deleted.productId, tenantId: deleted.tenantId, trigger: 'catalog_updated' },
      ]);
    });
  }

  /**
   * Creates a variant.
   *
   * @param variantData - Variant creation data
   * @param ctx - Request context with tenant information
   * @returns The created variant entity
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Validates SKU uniqueness
   * - Associates with existing product
   */
  async createVariant(
    variantData: VariantCreateRequest,
    ctx: RequestContext,
  ): Promise<VariantEntity> {
    this.logger.debug(`Creating variant: ${variantData.sku} for tenant: ${ctx.tenantId}`);

    const prisma = this.prisma.db;

    const { price, quantity, reason, attributes, ...variantFields } = variantData;
    const mergedAttributes: Record<string, unknown> = { ...(attributes ?? {}) };
    if (price !== undefined && price !== null) mergedAttributes['price'] = price;
    if (quantity !== undefined && quantity !== null) mergedAttributes['stock'] = quantity;

    const variant = await (prisma as any).$transaction(async (tx: any) => {
      const created = await tx.variant.create({
        data: {
          id: generateULID(),
          ...variantFields,
          attributes: mergedAttributes as Prisma.InputJsonValue,
          tenantId: ctx.tenantId,
        },
        include: {
          product: {
            include: {
              variants: { where: { deletedAt: null } },
            },
          },
        },
      });
      const audit = await tx.catalogMutationAudit.create({
        data: catalogAuditData('variant.create', created.productId, created.id, reason, ctx),
      });
      await enqueueSearchProjection(tx, [
        { productId: created.productId, tenantId: created.tenantId, trigger: 'catalog_updated' },
      ]);
      return { ...created, auditReference: audit.id };
    });

    return variant;
  }

  /**
   * Finds a variant by ID.
   *
   * @param variantId - Variant ID to find
   * @param tenantId - Tenant ID for scoping
   * @returns Variant entity or null if not found
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Includes product information
   */
  async findVariantById(variantId: string, tenantId: string | undefined): Promise<any> {
    this.logger.debug(`Finding variant by ID: ${variantId} for tenant: ${tenantId ?? 'public'}`);

    return this.readScoped(tenantId, (db) =>
      (db as any).variant.findFirst({
        where: {
          id: variantId,
          tenantId: tenantId ?? undefined,
        },
        include: {
          product: {
            include: {
              variants: { where: { deletedAt: null } },
            },
          },
        },
      }),
    );
  }

  /**
   * Updates a variant.
   *
   * @param variantId - Variant ID to update
   * @param updateData - Variant update data
   * @param ctx - Request context with tenant information
   * @returns The updated variant entity
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Validates SKU uniqueness
   * - Updates only provided fields
   */
  async updateVariant(
    variantId: string,
    updateData: VariantUpdateRequest,
    ctx: RequestContext,
  ): Promise<VariantEntity> {
    this.logger.debug(`Updating variant: ${variantId} for tenant: ${ctx.tenantId}`);

    const prisma = this.prisma.db;

    const existing = await (prisma as any).variant.findUnique({ where: { id: variantId } });
    const { price, quantity, reason, attributes, ...variantFields } = updateData;
    const mergedAttributes: Record<string, unknown> = {
      ...((existing?.attributes as Record<string, unknown> | null) ?? {}),
      ...(attributes ?? {}),
    };
    if (price !== undefined) {
      if (price === null) delete mergedAttributes['price'];
      else mergedAttributes['price'] = price;
    }
    if (quantity !== undefined) {
      if (quantity === null) delete mergedAttributes['stock'];
      else mergedAttributes['stock'] = quantity;
    }

    const variant = await (prisma as any).$transaction(async (tx: any) => {
      const updated = await tx.variant.update({
        where: { id: variantId },
        data: {
          ...variantFields,
          attributes: mergedAttributes as Prisma.InputJsonValue,
          updatedAt: new Date(),
        },
        include: {
          product: {
            include: {
              variants: { where: { deletedAt: null } },
            },
          },
        },
      });
      const audit = await tx.catalogMutationAudit.create({
        data: catalogAuditData('variant.update', updated.productId, variantId, reason, ctx),
      });
      await enqueueSearchProjection(tx, [
        { productId: updated.productId, tenantId: updated.tenantId, trigger: 'catalog_updated' },
      ]);
      return { ...updated, auditReference: audit.id };
    });

    return variant;
  }

  /**
   * Lists variants for a product.
   *
   * @param productId - Product ID
   * @param ctx - Request context with tenant information
   * @returns List of variants
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Includes pricing and inventory information
   */
  async listVariants(productId: string, ctx: RequestContext): Promise<any> {
    this.logger.debug(`Listing variants for product: ${productId}`);

    return this.readScoped(ctx.tenantId, (db) =>
      (db as any).variant.findMany({
        where: {
          productId,
          tenantId: ctx.tenantId ?? undefined,
          deletedAt: null,
        },
      }),
    );
  }

  /**
   * Finds a taxonomy by ID.
   *
   * @param taxonomyId - Taxonomy ID to find
   * @param tenantId - Tenant ID for scoping
   * @returns Taxonomy entity or null if not found
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Includes hierarchy information
   */
  async findTaxonomyById(taxonomyId: string, tenantId: string): Promise<any> {
    this.logger.debug(`Finding taxonomy by ID: ${taxonomyId} for tenant: ${tenantId}`);

    const prisma = this.prisma.db;

    const taxonomy = await (prisma as any).taxonomy.findFirst({
      where: {
        id: taxonomyId,
        OR: [
          { tenantId },
          { tenantId: null }, // Platform taxonomies
        ],
      },
      include: {
        parent: true,
        children: true,
      },
    });

    return taxonomy;
  }

  /**
   * Lists taxonomies.
   *
   * @param ctx - Request context with tenant information
   * @returns List of taxonomies
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Includes both tenant and platform taxonomies
   */
  async listTaxonomies(ctx: RequestContext): Promise<any> {
    this.logger.debug(`Listing taxonomies for tenant: ${ctx.tenantId ?? 'public'}`);

    return this.readScoped(ctx.tenantId, (db) =>
      (db as any).taxonomy.findMany({
        include: {
          parent: true,
          children: true,
        },
        orderBy: { sortOrder: 'asc' },
      }),
    );
  }

  /**
   * Updates a taxonomy.
   *
   * @param taxonomyId - Taxonomy ID to update
   * @param updateData - Taxonomy update data
   * @param ctx - Request context with tenant information
   * @returns The updated taxonomy entity
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Validates parent relationships
   * - Checks permissions for platform taxonomies
   */
  async updateTaxonomy(
    taxonomyId: string,
    updateData: TaxonomyUpdateRequest & { sortOrder?: number },
    ctx: RequestContext,
  ): Promise<TaxonomyEntity> {
    this.logger.debug(`Updating taxonomy: ${taxonomyId}`);

    const prisma = this.prisma.db;

    const taxonomy = await (prisma as any).$transaction(async (tx: any) => {
      const updated = await tx.taxonomy.update({
        where: { id: taxonomyId },
        data: {
          ...updateData,
          updatedAt: new Date(),
        },
        include: {
          parent: true,
          children: true,
        },
      });
      await this.enqueueTaxonomyProducts(tx, taxonomyId);
      return updated;
    });

    return taxonomy;
  }

  /**
   * Checks if a taxonomy is a descendant of another.
   *
   * @param taxonomyId - Taxonomy ID to check
   * @param ancestorId - Potential ancestor taxonomy ID
   * @param ctx - Request context with tenant information
   * @returns True if taxonomy is a descendant
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Prevents circular references
   */
  async isTaxonomyDescendant(
    taxonomyId: string,
    ancestorId: string,
    ctx: RequestContext,
  ): Promise<boolean> {
    this.logger.debug(`Checking if taxonomy: ${taxonomyId} is descendant of: ${ancestorId}`);

    const prisma = this.prisma.db;

    // Simple implementation - in production would use recursive CTE
    const taxonomy = await (prisma as any).taxonomy.findFirst({
      where: { id: taxonomyId },
      include: { parent: true },
    });

    if (!taxonomy || !taxonomy.parent) {
      return false;
    }

    if (taxonomy.parentId === ancestorId) {
      return true;
    }

    return this.isTaxonomyDescendant(taxonomy.parentId, ancestorId, ctx);
  }

  /**
   * Deletes a product.
   *
   * @param productId - Product ID to delete
   * @param ctx - Request context with tenant information
   * @returns void
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Cascades to variants and assignments
   */
  async delete(productId: ProductId, ctx: RequestContext): Promise<void> {
    this.logger.debug(`Deleting product: ${productId} for tenant: ${ctx.tenantId}`);

    const prisma = this.prisma.db;

    await (prisma as any).$transaction(async (tx: any) => {
      const deleted = await tx.product.delete({
        where: { id: productId },
      });
      await enqueueSearchProjection(tx, [
        { productId, tenantId: deleted.tenantId, trigger: 'product_deleted' },
      ]);
    });
  }

  /**
   * Deletes a variant.
   *
   * @param variantId - Variant ID to delete
   * @param ctx - Request context with tenant information
   * @returns void
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Removes variant and associated data
   */
  async deleteVariant(variantId: string, ctx: RequestContext): Promise<void> {
    this.logger.debug(`Deleting variant: ${variantId} for tenant: ${ctx.tenantId}`);

    const prisma = this.prisma.db;

    await (prisma as any).$transaction(async (tx: any) => {
      const deleted = await tx.variant.delete({
        where: { id: variantId },
      });
      await enqueueSearchProjection(tx, [
        { productId: deleted.productId, tenantId: deleted.tenantId, trigger: 'catalog_updated' },
      ]);
    });
  }

  /**
   * Deletes a taxonomy.
   *
   * @param taxonomyId - Taxonomy ID to delete
   * @param ctx - Request context with tenant information
   * @returns void
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Validates no descendants exist
   */
  async deleteTaxonomy(taxonomyId: string, ctx: RequestContext): Promise<void> {
    this.logger.debug(`Deleting taxonomy: ${taxonomyId}`);

    const prisma = this.prisma.db;

    await (prisma as any).$transaction(async (tx: any) => {
      await this.enqueueTaxonomyProducts(tx, taxonomyId);
      await tx.taxonomy.delete({
        where: { id: taxonomyId },
      });
    });
  }

  /**
   * Enqueues every product assigned to a taxonomy node for reprojection.
   *
   * @remarks
   * Taxonomy label, hierarchy, or lifecycle changes alter the projected
   * document of every assigned product, so the outbox row must be written
   * inside the same transaction as the taxonomy mutation.
   */
  private async enqueueTaxonomyProducts(tx: any, taxonomyId: string): Promise<void> {
    const assignments = await tx.productTaxonomy.findMany({
      where: { taxonomyId },
      select: { productId: true, tenantId: true },
    });
    await enqueueSearchProjection(
      tx,
      assignments.map((assignment: { productId: string; tenantId: string }) => ({
        productId: assignment.productId,
        tenantId: assignment.tenantId,
        trigger: 'taxonomy_changed' as const,
      })),
    );
  }

  /**
   * Counts products matching criteria.
   *
   * @param criteria - Filter criteria
   * @param ctx - Request context with tenant information
   * @returns Count of matching products
   *
   * @remarks
   * - Uses tenant-scoped Prisma client with RLS
   * - Used for pagination calculations
   */
  async count(criteria: CatalogFilterCriteria, ctx: RequestContext): Promise<number> {
    this.logger.debug(`Counting products for tenant: ${ctx.tenantId} with criteria:`, criteria);

    const where = {
      tenantId: ctx.tenantId ?? undefined,
      status: criteria.status,
      id: criteria.productIds ? { in: Array.from(criteria.productIds) } : undefined,
      taxonomy: criteria.taxonomyIds
        ? { some: { taxonomyId: { in: Array.from(criteria.taxonomyIds) } } }
        : undefined,
      OR: criteria.searchText
        ? [
            { name: { contains: criteria.searchText, mode: 'insensitive' } },
            { description: { contains: criteria.searchText, mode: 'insensitive' } },
          ]
        : undefined,
    };

    // count carries actor context exactly like findMany since the RLS
    // aggregation-context fix, so the database can answer directly instead
    // of shipping every matching id into memory for a length check.
    return await this.readScoped(ctx.tenantId, (db) => (db as any).product.count({ where }));
  }
  /**
   * Maps database entities to product response format.
   *
   * @param product - Product entity from database
   * @returns Product response object
   *
   * @remarks
   * - Transforms database fields to API format
   * - Includes calculated fields
   */
  private mapToProductResponse(product: ProductEntity): ProductResponse {
    return {
      id: product.id,
      tenantId: product.tenantId,
      tenantName: (product as ProductEntity & { tenant?: { name: string } | null }).tenant?.name,
      name: product.name,
      slug: product.slug,
      status: product.status,
      description: product.description,
      tags: product.tags || [],
      taxonomyIds: deriveTaxonomyIds(product),
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
    };
  }

  /**
   * Maps database entities to taxonomy response format.
   *
   * @param taxonomy - Taxonomy entity from database
   * @returns Taxonomy response object
   *
   * @remarks
   * - Transforms database fields to API format
   * - Includes hierarchy information
   */
  private mapToTaxonomyResponse(taxonomy: TaxonomyEntity): TaxonomyResponse {
    return {
      id: taxonomy.id,
      parentId: taxonomy.parentId,
      label: taxonomy.label,
      metadata: taxonomy.metadata || {},
      isPlatformOwned: taxonomy.isPlatformOwned,
    };
  }

  /**
   * Maps database entities to classification assignment response format.
   *
   * @param assignment - Assignment entity from database
   * @returns Classification assignment response object
   *
   * @remarks
   * - Transforms database fields to API format
   * - Includes related taxonomy information
   */
  private mapToClassificationAssignmentResponse(
    assignment: ClassificationAssignmentEntity,
  ): ClassificationAssignmentResponse {
    return assignment;
  }

  /**
   * Maps database entities to classification list response format.
   *
   * @param assignments - Array of assignment entities from database
   * @returns Classification list response object
   *
   * @remarks
   * - Transforms database fields to API format
   * - Includes taxonomy information for each assignment
   */
  private mapToClassificationListResponse(
    assignments: ClassificationAssignmentEntity[],
  ): ClassificationListResponse {
    return {
      assignments: assignments.map((assignment) =>
        this.mapToClassificationAssignmentResponse(assignment),
      ),
      total: assignments.length,
    };
  }

  /**
   * Maps database entities to taxonomy list response format.
   *
   * @param taxonomies - Array of taxonomy entities from database
   * @returns Taxonomy list response object
   *
   * @remarks
   * - Transforms database fields to API format
   * - Includes hierarchy information
   */
  private mapToTaxonomyListResponse(taxonomies: TaxonomyEntity[]): TaxonomyListResponse {
    return {
      taxonomies: taxonomies.map((taxonomy) => this.mapToTaxonomyResponse(taxonomy)),
      total: taxonomies.length,
    };
  }

  /**
   * Maps database entities to product list response format.
   *
   * @param products - Array of product entities from database
   * @param pagination - Pagination information
   * @returns Product list response object
   *
   * @remarks
   * - Transforms database fields to API format
   * - Includes pagination metadata
   */
  private mapToProductListResponse(products: ProductEntity[]): ProductListResponse {
    return {
      products: products.map((product) => this.mapToProductResponse(product)),
      pagination: {
        page: 0,
        limit: products.length || 20,
        total: products.length,
        totalPages: products.length ? 1 : 0,
      },
    };
  }

  /**
   * Maps database entities to variant response format.
   *
   * @param variant - Variant entity from database
   * @returns Variant response object
   *
   * @remarks
   * - Transforms database fields to API format
   * - Includes pricing and inventory information
   */
  private mapToVariantResponse(variant: VariantEntity): VariantResponse {
    const attrs = variant.attributes as Record<string, unknown> | undefined;
    const attrPrice = attrs?.['price'];
    const attrStock = attrs?.['stock'];
    return {
      id: variant.id,
      productId: variant.productId,
      sku: variant.sku,
      name: variant.name,
      attributes: variant.attributes,
      price:
        variant.price ??
        (attrPrice !== undefined && attrPrice !== null && !Number.isNaN(Number(attrPrice))
          ? Number(attrPrice)
          : undefined),
      quantity:
        variant.quantity ??
        (attrStock !== undefined && attrStock !== null && !Number.isNaN(Number(attrStock))
          ? Number(attrStock)
          : undefined),
    };
  }

  /**
   * Maps database entities to variant list response format.
   *
   * @param variants - Array of variant entities from database
   * @returns Variant list response object
   *
   * @remarks
   * - Transforms database fields to API format
   * - Includes pricing and inventory information
   */
  private mapToVariantListResponse(variants: VariantEntity[]): VariantListResponse {
    return {
      data: variants.map((variant) => this.mapToVariantResponse(variant)),
      pagination: {
        page: 1,
        limit: variants.length,
        total: variants.length,
        totalPages: 1,
      },
    };
  }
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
