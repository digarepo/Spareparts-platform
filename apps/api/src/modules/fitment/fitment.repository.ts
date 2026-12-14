import { Injectable, Logger } from '@nestjs/common';
import { generateULID } from '@spareparts/contracts';

import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import { enqueueSearchProjection } from '../../prisma/search-projection-queue';

/**
 * Repository for Domain AO fitment data access.
 *
 * @remarks
 * - **Tenancy:** edge and part-number rows are tenant-isolated by RLS; the
 *   queries below never carry tenant filters because the database boundary
 *   is the enforcement point. Vehicle reference rows are platform-governed
 *   shared data readable by every actor.
 * - **Threading/Async:** all methods are async and rely on the ALS context
 *   established by the request interceptor or an explicit public-read scope.
 */
@Injectable()
export class FitmentRepository {
  private readonly logger = new Logger(FitmentRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Runs a read in the correct context for the caller: the ambient ALS
   * context when one exists (authenticated tenant/platform/customer traffic,
   * where RLS already governs visibility), or the bounded public-read
   * context for anonymous storefront traffic. Installing the public context
   * unconditionally would clobber the caller's authenticated context and
   * fail closed, because AsyncLocalStorage scoping is replacement rather
   * than layering.
   */
  private async publicRead<T>(fn: (db: any) => Promise<T>): Promise<T> {
    if (AuthContextManager.getContext()) {
      return await fn(this.prisma.db);
    }
    return await AuthContextManager.withPublicReadContext(async () => await fn(this.prisma.db));
  }

  // ---------------------------------------------------------------- vehicles

  async listVehicles(filters: { make?: string; model?: string; limit: number; offset: number }) {
    return await this.publicRead(async (db) => {
      const where = {
        ...(filters.make ? { make: { equals: filters.make, mode: 'insensitive' as const } } : {}),
        ...(filters.model
          ? { model: { contains: filters.model, mode: 'insensitive' as const } }
          : {}),
      };
      const [vehicles, total] = await Promise.all([
        db.vehicle.findMany({
          where,
          orderBy: [{ make: 'asc' }, { model: 'asc' }, { yearStart: 'asc' }],
          take: filters.limit,
          skip: filters.offset,
        }),
        db.vehicle.count({ where }),
      ]);
      return { vehicles, total };
    });
  }

  async findVehicleById(vehicleId: string) {
    return await this.publicRead(async (db) => db.vehicle.findUnique({ where: { id: vehicleId } }));
  }

  async createVehicle(data: {
    make: string;
    model: string;
    generation: string;
    yearStart: number;
    yearEnd: number;
    marketVariant: string;
  }) {
    return await (this.prisma.db as any).vehicle.create({
      data: { id: generateULID(), ...data },
    });
  }

  async updateVehicle(
    vehicleId: string,
    data: Partial<{
      make: string;
      model: string;
      generation: string;
      yearStart: number;
      yearEnd: number;
      marketVariant: string;
    }>,
  ) {
    return await (this.prisma.db as any).$transaction(async (tx: any) => {
      const vehicle = await tx.vehicle.update({
        where: { id: vehicleId },
        data,
      });
      const edges = await tx.fitmentEdge.findMany({
        where: { vehicleId },
        select: { productId: true, tenantId: true },
      });
      await enqueueSearchProjection(
        tx,
        edges.map((edge: { productId: string; tenantId: string }) => ({
          productId: edge.productId,
          tenantId: edge.tenantId,
          trigger: 'catalog_updated' as const,
        })),
      );
      return vehicle;
    });
  }

  async countEdgesForVehicle(vehicleId: string): Promise<number> {
    return await (this.prisma.db as any).fitmentEdge.count({ where: { vehicleId } });
  }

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
        entityType: 'vehicle',
        entityId: data.entityId,
        detail: data.detail,
        reason: data.reason,
        correlationId: data.correlationId,
      },
    });
  }

  // ------------------------------------------------------------- part numbers

  async listPartNumbers(productId: string) {
    return await (this.prisma.db as any).partNumber.findMany({
      where: { productId },
      orderBy: [{ kind: 'asc' }, { normalizedValue: 'asc' }],
    });
  }

  async createPartNumber(data: {
    tenantId: string;
    productId: string;
    variantId: string | null;
    kind: string;
    value: string;
    normalizedValue: string;
  }) {
    return await (this.prisma.db as any).partNumber.create({
      data: { id: generateULID(), ...data },
    });
  }

  async deletePartNumber(partNumberId: string) {
    return await (this.prisma.db as any).partNumber.delete({ where: { id: partNumberId } });
  }

  async findPartNumberById(partNumberId: string) {
    return await (this.prisma.db as any).partNumber.findUnique({ where: { id: partNumberId } });
  }

  // ------------------------------------------------------------- fitment edges

  async listEdgesForProduct(productId: string) {
    return await (this.prisma.db as any).fitmentEdge.findMany({
      where: { productId },
      include: { vehicle: true },
      orderBy: [{ createdAt: 'asc' }],
    });
  }

  async createEdge(data: {
    tenantId: string;
    productId: string;
    vehicleId: string;
    kind: string;
    yearStart: number | null;
    yearEnd: number | null;
    source: string;
    assertedBy: string;
    note: string | null;
  }) {
    return await (this.prisma.db as any).$transaction(async (tx: any) => {
      const edge = await tx.fitmentEdge.create({
        data: { id: generateULID(), ...data },
        include: { vehicle: true },
      });
      await enqueueSearchProjection(tx, [
        { productId: edge.productId, tenantId: edge.tenantId, trigger: 'catalog_updated' },
      ]);
      return edge;
    });
  }

  async deleteEdge(edgeId: string) {
    return await (this.prisma.db as any).$transaction(async (tx: any) => {
      const edge = await tx.fitmentEdge.delete({ where: { id: edgeId } });
      await enqueueSearchProjection(tx, [
        { productId: edge.productId, tenantId: edge.tenantId, trigger: 'catalog_updated' },
      ]);
      return edge;
    });
  }

  async findEdgeById(edgeId: string) {
    return await (this.prisma.db as any).fitmentEdge.findUnique({ where: { id: edgeId } });
  }

  /**
   * Public read of edges for a single product. RLS bounds the rows to
   * published products; the service treats absence as unconfirmed, never as
   * incompatibility.
   */
  async listPublicEdgesForProduct(productId: string) {
    return await this.publicRead(async (db) =>
      db.fitmentEdge.findMany({
        where: { productId },
        include: { vehicle: true },
        orderBy: [{ createdAt: 'asc' }],
      }),
    );
  }

  /**
   * Public read of every declared edge for one vehicle. The RLS boundary
   * already restricts rows to published products for anonymous traffic.
   * Tier-2 relatedness derives exclusively from these declared assertions
   * (Domain AO); the service applies exclusion precedence before any
   * product id reaches a buyer.
   */
  async listPublicEdgesForVehicle(vehicleId: string) {
    return await this.publicRead(async (db) =>
      db.fitmentEdge.findMany({
        where: { vehicleId },
        include: { vehicle: true },
        orderBy: [{ createdAt: 'desc' }],
      }),
    );
  }

  // --------------------------------------------------------- customer vehicles

  async listCustomerVehicles() {
    return await (this.prisma.db as any).customerVehicle.findMany({
      include: { vehicle: true },
      orderBy: [{ createdAt: 'asc' }],
    });
  }

  async createCustomerVehicle(data: {
    accountId: string;
    vehicleId: string;
    year: number | null;
    label: string | null;
  }) {
    return await (this.prisma.db as any).customerVehicle.create({
      data: { id: generateULID(), ...data },
      include: { vehicle: true },
    });
  }

  async deleteCustomerVehicle(customerVehicleId: string) {
    return await (this.prisma.db as any).customerVehicle.delete({
      where: { id: customerVehicleId },
    });
  }

  async findCustomerVehicleById(customerVehicleId: string) {
    return await (this.prisma.db as any).customerVehicle.findUnique({
      where: { id: customerVehicleId },
    });
  }

  // ------------------------------------------------------------ shared helpers

  async productExistsInTenant(productId: string): Promise<boolean> {
    const row = await (this.prisma.db as any).product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    return row !== null;
  }

  async variantBelongsToProduct(variantId: string, productId: string): Promise<boolean> {
    const row = await (this.prisma.db as any).variant.findFirst({
      where: { id: variantId, productId },
      select: { id: true },
    });
    return row !== null;
  }

  async recordCatalogAudit(data: {
    tenantId: string;
    productId: string;
    action: string;
    actorAccountId: string | null;
    actorType: string;
    reason: string | null;
    correlationId: string;
  }) {
    return await (this.prisma.db as any).catalogMutationAudit.create({
      data: {
        id: generateULID(),
        tenantId: data.tenantId,
        productId: data.productId,
        variantId: null,
        action: data.action,
        actorAccountId: data.actorAccountId,
        actorType: data.actorType,
        reason: data.reason,
        correlationId: data.correlationId,
      },
    });
  }
}
