import { Injectable, Logger, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import type { RequestContext } from '@spareparts/contracts';
import type { InventoryAllocation, InventoryItem, InventoryReservation } from '@prisma/client';
import { generateULID, normalizePartNumber, StockMovementType } from '@spareparts/contracts';

/**
 * Inventory repository with atomic transactions and strict tenant isolation.
 *
 * @remarks
 * - Uses Prisma $transaction for true atomic integrity
 * - Implements Compare-and-Swap (CAS) for race condition prevention
 * - Enforces strict tenant scoping on ALL queries
 * - Zero-Trust: No fallbacks or assumptions
 * - Ghost Mutation Prevention: Every stock change has matching audit record
 */
@Injectable()
export class InventoryRepository {
  private readonly logger = new Logger(InventoryRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Finds inventory item by tenant and variant with strict tenant scoping.
   *
   * @param tenantId - Tenant identifier (REQUIRED)
   * @param catalogVariantId - Catalog variant identifier
   * @param context - Request context for tenant verification
   * @returns Inventory item or null if not found
   * @throws Error - If tenant context is invalid
   */
  async findByTenantAndVariant(
    tenantId: string,
    catalogVariantId: string,
    context: RequestContext,
  ): Promise<InventoryItem | null> {
    // ZERO TRUST: Verify tenant context matches request
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    this.logger.log(`Finding inventory: tenant=${tenantId}, variant=${catalogVariantId}`);

    // STRICT TENANT SCOPING: tenantId is ALWAYS in where clause
    const inventory = await this.prisma.db.inventoryItem.findFirst({
      where: {
        tenantId, // HARD REQUIREMENT
        catalogVariantId,
      },
    });

    return inventory;
  }

  /**
   * Atomically updates quantities with audit trail in a single transaction.
   *
   * @param tenantId - Tenant identifier (REQUIRED)
   * @param catalogVariantId - Catalog variant identifier
   * @param updates - Quantity updates to apply
   * @param reason - Reason for the change
   * @param referenceId - External reference identifier
   * @param metadata - Additional metadata
   * @param context - Request context for tenant verification
   * @returns Updated inventory item
   * @throws ConflictException - If CAS condition fails (race condition)
   * @throws NotFoundException - If inventory item not found
   */
  async updateQuantities(
    tenantId: string,
    catalogVariantId: string,
    updates: {
      onHandQuantity?: number;
      reservedQuantity?: number;
      allocatedQuantity?: number;
    },
    reason: string,
    referenceId: string | undefined,
    metadata: Record<string, any> | undefined,
    context: RequestContext,
  ): Promise<InventoryItem & { stockMovementId?: string; auditEventId: string }> {
    // ZERO TRUST: Verify tenant context matches request
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    this.logger.log(`Updating quantities: tenant=${tenantId}, variant=${catalogVariantId}`);

    // Get current state for CAS verification
    const current = await this.findByTenantAndVariant(tenantId, catalogVariantId, context);
    if (!current) {
      throw new ConflictException(
        `Inventory not found for tenant=${tenantId}, variant=${catalogVariantId}`,
      );
    }

    // ATOMIC TRANSACTION: Ensure inventory update and stock movement creation happen together
    const movementId = generateULID();
    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      await this.installAuditContext(tx, reason, referenceId, metadata, context, movementId);

      // Build update data
      const updateData: any = {};

      if (updates.onHandQuantity !== undefined) {
        updateData.onHandQuantity = updates.onHandQuantity;
      }

      if (updates.reservedQuantity !== undefined) {
        updateData.reservedQuantity = updates.reservedQuantity;
      }

      if (updates.allocatedQuantity !== undefined) {
        updateData.allocatedQuantity = updates.allocatedQuantity;
      }

      // Build CAS where clause - ONLY check fields being changed
      const casWhere: any = {
        tenantId_catalogVariantId: {
          tenantId,
          catalogVariantId,
        },
      };

      // Only include quantity fields that are actually being changed
      if (updates.onHandQuantity !== undefined) {
        casWhere.onHandQuantity = current.onHandQuantity;
      }
      if (updates.reservedQuantity !== undefined) {
        casWhere.reservedQuantity = current.reservedQuantity;
      }
      if (updates.allocatedQuantity !== undefined) {
        casWhere.allocatedQuantity = current.allocatedQuantity;
      }

      // COMPARE-AND-SWAP: Include only changed fields in where clause to prevent race conditions
      const updatedInventory = await tx.inventoryItem.update({
        where: casWhere,
        data: {
          ...updateData,
          updatedAt: new Date(),
        },
      });

      // GHOST MUTATION PREVENTION: Create matching audit record in same transaction
      const quantityChange = this.calculateQuantityChange(current, updatedInventory);

      if (quantityChange !== 0) {
        await tx.stockMovement.create({
          data: {
            id: movementId,
            inventoryId: updatedInventory.id,
            tenantId: tenantId,
            movementType: this.determineMovementType(updates, quantityChange),
            quantity: Math.abs(quantityChange),
            reason: reason || 'System update',
            ...(metadata?.reasonCode ? { reasonCode: metadata.reasonCode } : {}),
            referenceId: referenceId || null,
            initiatedBy: this.extractInitiator(context),
            createdAt: new Date(),
          },
        });
      }

      // The audit feed surfaces trigger-written inventory_audit_events rows, so the
      // receipt reference must resolve to that row rather than the stock movement id.
      const auditEvent = await tx.inventoryAuditEvent.findFirst({
        where: { inventoryId: updatedInventory.id, eventType: 'inventory_updated' },
        orderBy: { createdAt: 'desc' },
      });
      if (!auditEvent) {
        throw new Error('Inventory update audit evidence was not written');
      }

      this.logger.log(
        `Quantities updated atomically: tenant=${tenantId}, variant=${catalogVariantId}, ` +
          `movementId=${movementId}, auditEventId=${auditEvent.id}`,
      );

      return {
        ...updatedInventory,
        stockMovementId: quantityChange !== 0 ? movementId : undefined,
        auditEventId: auditEvent.id,
      };
    });
  }

  /**
   * Atomically reserves stock with CAS protection and audit trail.
   *
   * @param tenantId - Tenant identifier (REQUIRED)
   * @param catalogVariantId - Catalog variant identifier
   * @param quantity - Quantity to reserve
   * @param reason - Reason for reservation
   * @param referenceId - External reference identifier
   * @param metadata - Additional metadata
   * @param context - Request context for tenant verification
   * @returns Updated inventory item
   * @throws ConflictException - If insufficient stock or race condition
   */
  async reserveStock(
    tenantId: string,
    catalogVariantId: string,
    quantity: number,
    reason: string,
    referenceId: string | undefined,
    metadata: Record<string, any> | undefined,
    context: RequestContext,
    options?: {
      purpose?: 'cart' | 'order' | 'manual' | 'system';
      expiresAt?: Date;
    },
  ): Promise<
    InventoryItem & {
      reservationId: string;
      stockMovementId: string;
      reservation: InventoryReservation;
    }
  > {
    // ZERO TRUST: Verify tenant context matches request
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    this.logger.log(
      `Reserving stock: tenant=${tenantId}, variant=${catalogVariantId}, quantity=${quantity}`,
    );

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const reservationId = generateULID();
      await this.installAuditContext(
        tx,
        reason,
        referenceId,
        { ...metadata, reservationId, reservationPurpose: options?.purpose },
        context,
        reservationId,
      );

      try {
        const updatedRows = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE inventory_items
          SET reserved_quantity = reserved_quantity + ${quantity},
              updated_at = NOW()
          WHERE tenant_id = ${tenantId}
            AND catalog_variant_id = ${catalogVariantId}
            AND is_active = TRUE
            AND on_hand_quantity - reserved_quantity - allocated_quantity >= ${quantity}
          RETURNING id
        `;

        if (updatedRows.length !== 1) {
          throw new ConflictException(
            `Insufficient available stock or inventory not found for tenant=${tenantId}, variant=${catalogVariantId}, requested=${quantity}`,
          );
        }

        const inventoryId = updatedRows[0]!.id;
        const updatedInventory = await tx.inventoryItem.findUniqueOrThrow({
          where: { id: inventoryId },
        });

        const reservation = await tx.inventoryReservation.create({
          data: {
            id: reservationId,
            tenantId,
            inventoryId,
            quantity,
            purpose: options?.purpose ?? 'manual',
            status: 'active',
            expiresAt: options?.expiresAt ?? null,
            referenceId: referenceId || null,
          },
        });

        await tx.stockMovement.create({
          data: {
            id: reservationId,
            inventoryId,
            tenantId,
            movementType: StockMovementType.RESERVATION,
            quantity,
            reason: reason || 'Stock reservation',
            referenceId: referenceId || null,
            initiatedBy: this.extractInitiator(context),
            createdAt: new Date(),
          },
        });

        this.logger.log(
          `Stock reserved atomically: tenant=${tenantId}, variant=${catalogVariantId}, ` +
            `quantity=${quantity}, reservationId=${reservationId}`,
        );

        return { ...updatedInventory, reservationId, stockMovementId: reservationId, reservation };
      } catch (error: any) {
        if (
          error instanceof ConflictException ||
          error.code === 'P2025' ||
          error.code === 'P2002'
        ) {
          throw new ConflictException(
            `Insufficient available stock or inventory not found for tenant=${tenantId}, variant=${catalogVariantId}, requested=${quantity}`,
          );
        }
        throw error;
      }
    });
  }

  /**
   * Atomically releases reserved stock with CAS protection and audit trail.
   *
   * @param tenantId - Tenant identifier (REQUIRED)
   * @param catalogVariantId - Catalog variant identifier
   * @param quantity - Quantity to release
   * @param reason - Reason for release
   * @param referenceId - External reference identifier
   * @param metadata - Additional metadata
   * @param context - Request context for tenant verification
   * @returns Updated inventory item
   * @throws ConflictException - If insufficient reserved stock or race condition
   */
  async releaseReservedStock(
    tenantId: string,
    reservationId: string,
    reason: string,
    metadata: Record<string, any> | undefined,
    context: RequestContext,
  ): Promise<InventoryItem & { stockMovementId: string; reservation: InventoryReservation }> {
    // ZERO TRUST: Verify tenant context matches request
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    this.logger.log(`Releasing reservation: tenant=${tenantId}, reservation=${reservationId}`);

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const reservation = await tx.inventoryReservation.findFirst({
        where: {
          id: reservationId,
          tenantId,
          status: 'active',
        },
      });

      if (!reservation) {
        throw new ConflictException(
          `Active reservation not found for tenant=${tenantId}, reservation=${reservationId}`,
        );
      }

      const releaseMovementId = generateULID();
      await this.installAuditContext(
        tx,
        reason,
        reservation.id,
        { ...metadata, reservationId: reservation.id },
        context,
        releaseMovementId,
      );

      const updatedRows = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE inventory_items
        SET reserved_quantity = reserved_quantity - ${reservation.quantity},
            updated_at = NOW()
        WHERE id = ${reservation.inventoryId}
          AND tenant_id = ${tenantId}
          AND reserved_quantity >= ${reservation.quantity}
        RETURNING id
      `;

      if (updatedRows.length !== 1) {
        throw new ConflictException(
          `Unable to release reservation ${reservation.id} without corrupting stock`,
        );
      }

      const releasedCount = await tx.inventoryReservation.updateMany({
        where: {
          id: reservation.id,
          tenantId,
          status: 'active',
        },
        data: {
          status: 'released',
          releasedAt: new Date(),
        },
      });

      if (releasedCount.count !== 1) {
        throw new ConflictException(`Reservation ${reservation.id} is no longer active`);
      }

      const updatedInventory = await tx.inventoryItem.findUniqueOrThrow({
        where: { id: reservation.inventoryId },
      });
      const releasedReservation = await tx.inventoryReservation.findUniqueOrThrow({
        where: { id: reservation.id },
      });

      await tx.stockMovement.create({
        data: {
          id: releaseMovementId,
          inventoryId: reservation.inventoryId,
          tenantId,
          movementType: StockMovementType.RELEASE,
          quantity: reservation.quantity,
          reason: reason || 'Reservation release',
          referenceId: reservation.id,
          initiatedBy: this.extractInitiator(context),
          createdAt: new Date(),
        },
      });

      this.logger.log(
        `Reservation released atomically: tenant=${tenantId}, reservation=${reservationId}, ` +
          `quantity=${reservation.quantity}, movementId=${releaseMovementId}`,
      );

      return {
        ...updatedInventory,
        stockMovementId: releaseMovementId,
        reservation: releasedReservation,
      };
    });
  }

  /**
   * Explicitly changes sellability and returns the trigger-written audit evidence.
   */
  async setSellability(
    tenantId: string,
    catalogVariantId: string,
    isSellable: boolean,
    reason: string,
    metadata: Record<string, any> | undefined,
    context: RequestContext,
  ): Promise<InventoryItem & { auditEventId: string }> {
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const mutationReference = generateULID();
      await this.installAuditContext(tx, reason, undefined, metadata, context, mutationReference);

      try {
        const updatedInventory = await tx.inventoryItem.update({
          where: {
            tenantId_catalogVariantId: { tenantId, catalogVariantId },
            isSellable: { not: isSellable },
          },
          data: {
            isSellable,
            updatedAt: new Date(),
          },
        });

        const auditEvent = await tx.inventoryAuditEvent.findFirst({
          where: { inventoryId: updatedInventory.id, eventType: 'inventory_updated' },
          orderBy: { createdAt: 'desc' },
        });
        if (!auditEvent) {
          throw new Error('Inventory audit evidence was not written');
        }

        return { ...updatedInventory, auditEventId: auditEvent.id };
      } catch (error: any) {
        if (error.code === 'P2025') {
          throw new ConflictException(
            `Inventory not found or already has requested sellability for tenant=${tenantId}, variant=${catalogVariantId}`,
          );
        }
        throw error;
      }
    });
  }

  /**
   * Creates a durable allocation, quantity mutation, and movement atomically.
   */
  async createAllocation(
    tenantId: string,
    catalogVariantId: string,
    quantity: number,
    purpose: 'order' | 'fulfillment',
    referenceId: string,
    metadata: Record<string, any> | undefined,
    context: RequestContext,
  ): Promise<InventoryItem & { allocation: InventoryAllocation; stockMovementId: string }> {
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const allocationId = generateULID();
      await this.installAuditContext(
        tx,
        `Allocation for ${purpose}`,
        referenceId,
        { ...metadata, allocationId, allocationPurpose: purpose },
        context,
        allocationId,
      );

      const updatedRows = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE inventory_items
        SET allocated_quantity = allocated_quantity + ${quantity},
            updated_at = NOW()
        WHERE tenant_id = ${tenantId}
          AND catalog_variant_id = ${catalogVariantId}
          AND is_active = TRUE
          AND on_hand_quantity - reserved_quantity - allocated_quantity >= ${quantity}
        RETURNING id
      `;

      if (updatedRows.length !== 1) {
        throw new ConflictException(
          `Insufficient available stock or inventory not found for tenant=${tenantId}, variant=${catalogVariantId}, requested=${quantity}`,
        );
      }

      const inventoryId = updatedRows[0]!.id;
      try {
        const allocation = await tx.inventoryAllocation.create({
          data: {
            id: allocationId,
            tenantId,
            inventoryId,
            quantity,
            purpose,
            referenceId,
          },
        });

        await tx.stockMovement.create({
          data: {
            id: allocationId,
            inventoryId,
            tenantId,
            movementType: StockMovementType.ALLOCATION,
            quantity,
            reason: `Allocation for ${purpose}`,
            referenceId,
            initiatedBy: this.extractInitiator(context),
            createdAt: new Date(),
          },
        });

        const updatedInventory = await tx.inventoryItem.findUniqueOrThrow({
          where: { id: inventoryId },
        });
        return { ...updatedInventory, allocation, stockMovementId: allocationId };
      } catch (error: any) {
        if (error.code === 'P2002') {
          throw new ConflictException(
            `Allocation reference already exists for tenant=${tenantId}, reference=${referenceId}`,
          );
        }
        throw error;
      }
    });
  }

  /**
   * Reverses a durable allocation as an explicit compensating action.
   */
  async reverseAllocation(
    tenantId: string,
    allocationId: string,
    reason: string,
    metadata: Record<string, any> | undefined,
    context: RequestContext,
  ): Promise<InventoryItem & { allocation: InventoryAllocation; stockMovementId: string }> {
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const allocation = await tx.inventoryAllocation.findFirst({
        where: { id: allocationId, tenantId, reversedAt: null },
      });
      if (!allocation) {
        throw new ConflictException(
          `Active allocation not found for tenant=${tenantId}, allocation=${allocationId}`,
        );
      }

      const reversalMovementId = generateULID();
      await this.installAuditContext(
        tx,
        reason,
        allocation.id,
        { ...metadata, allocationId: allocation.id },
        context,
        reversalMovementId,
      );

      const updatedRows = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE inventory_items
        SET allocated_quantity = allocated_quantity - ${allocation.quantity},
            updated_at = NOW()
        WHERE id = ${allocation.inventoryId}
          AND tenant_id = ${tenantId}
          AND allocated_quantity >= ${allocation.quantity}
        RETURNING id
      `;
      if (updatedRows.length !== 1) {
        throw new ConflictException(
          `Unable to reverse allocation ${allocation.id} without corrupting stock`,
        );
      }

      const reversedCount = await tx.inventoryAllocation.updateMany({
        where: { id: allocation.id, tenantId, reversedAt: null },
        data: { reversedAt: new Date() },
      });
      if (reversedCount.count !== 1) {
        throw new ConflictException(`Allocation ${allocation.id} is no longer active`);
      }

      await tx.stockMovement.create({
        data: {
          id: reversalMovementId,
          inventoryId: allocation.inventoryId,
          tenantId,
          movementType: StockMovementType.DEALLOCATION,
          quantity: allocation.quantity,
          reason,
          referenceId: allocation.id,
          initiatedBy: this.extractInitiator(context),
          createdAt: new Date(),
        },
      });

      const updatedInventory = await tx.inventoryItem.findUniqueOrThrow({
        where: { id: allocation.inventoryId },
      });
      const reversedAllocation = await tx.inventoryAllocation.findUniqueOrThrow({
        where: { id: allocation.id },
      });
      return {
        ...updatedInventory,
        allocation: reversedAllocation,
        stockMovementId: reversalMovementId,
      };
    });
  }

  /**
   * Initializes tenant-owned inventory for an existing catalog variant.
   */
  async initializeInventory(
    tenantId: string,
    catalogVariantId: string,
    input: {
      openingQuantity: number;
      isSellable: boolean;
      lowStockThreshold?: number;
      reason: string;
      referenceId?: string;
      metadata?: Record<string, any>;
    },
    context: RequestContext,
  ): Promise<InventoryItem & { auditEventId: string; stockMovementId?: string }> {
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const variant = await tx.variant.findFirst({
        where: { id: catalogVariantId, tenantId },
        select: { id: true },
      });
      if (!variant) {
        throw new ConflictException(
          `Catalog variant not found for tenant=${tenantId}, variant=${catalogVariantId}`,
        );
      }

      const existing = await tx.inventoryItem.findFirst({
        where: { tenantId, catalogVariantId },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException(
          `Inventory already exists for tenant=${tenantId}, variant=${catalogVariantId}`,
        );
      }

      const inventoryId = generateULID();
      const stockMovementId = input.openingQuantity > 0 ? generateULID() : undefined;
      await this.installAuditContext(
        tx,
        input.reason,
        input.referenceId,
        { ...input.metadata, initialization: true },
        context,
        stockMovementId ?? inventoryId,
      );

      let inventory;
      try {
        inventory = await tx.inventoryItem.create({
          data: {
            id: inventoryId,
            tenantId,
            catalogVariantId,
            onHandQuantity: input.openingQuantity,
            reservedQuantity: 0,
            allocatedQuantity: 0,
            isActive: true,
            isSellable: input.isSellable,
            lowStockThreshold: input.lowStockThreshold ?? null,
          },
        });
      } catch (error: any) {
        if (error.code === 'P2002') {
          throw new ConflictException(
            `Inventory already exists for tenant=${tenantId}, variant=${catalogVariantId}`,
          );
        }
        throw error;
      }

      if (input.openingQuantity > 0 && stockMovementId) {
        await tx.stockMovement.create({
          data: {
            id: stockMovementId,
            inventoryId,
            tenantId,
            movementType: StockMovementType.INCREASE,
            quantity: input.openingQuantity,
            reason: input.reason,
            ...(input.metadata?.reasonCode ? { reasonCode: input.metadata.reasonCode } : {}),
            referenceId: input.referenceId || null,
            initiatedBy: this.extractInitiator(context),
            createdAt: new Date(),
          },
        });
      }

      const auditEvent = await tx.inventoryAuditEvent.findFirst({
        where: { inventoryId, eventType: 'inventory_created' },
        orderBy: { createdAt: 'desc' },
      });
      if (!auditEvent) {
        throw new Error('Inventory initialization audit evidence was not written');
      }

      return { ...inventory, auditEventId: auditEvent.id, stockMovementId };
    });
  }

  /**
   * Lists catalog variants owned by the tenant that do not yet have inventory records.
   * This is a bounded operational onboarding projection, not inventory state fabrication.
   */
  async listUntrackedVariants(
    tenantId: string,
    context: RequestContext,
    options: { search?: string; page?: number; limit: number },
  ) {
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    const search = options.search?.trim() || null;
    const normalizedPart = search ? normalizePartNumber(search) : null;
    const page = Math.max(1, options.page ?? 1);
    const offset = (page - 1) * options.limit;
    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const rows = await tx.$queryRaw<
        Array<{
          catalogVariantId: string;
          productId: string;
          productName: string;
          variantName: string;
          sku: string;
          createdAt: Date;
          totalCount: bigint;
        }>
      >`
        SELECT
          v.id AS "catalogVariantId",
          v."productId" AS "productId",
          p.name AS "productName",
          v.name AS "variantName",
          v.sku AS "sku",
          v."createdAt" AS "createdAt",
          COUNT(*) OVER() AS "totalCount"
        FROM "Variant" v
        INNER JOIN "Product" p ON p.id = v."productId" AND p."tenantId" = v."tenantId"
        LEFT JOIN inventory_items ii
          ON ii.tenant_id = v."tenantId"
         AND ii.catalog_variant_id = v.id
        WHERE v."tenantId" = ${tenantId}
          AND ii.id IS NULL
          AND (
            ${search}::text IS NULL
            OR v.sku ILIKE '%' || ${search} || '%'
            OR v.name ILIKE '%' || ${search} || '%'
            OR p.name ILIKE '%' || ${search} || '%'
            OR (
              ${normalizedPart}::text IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM part_numbers pn
                WHERE pn.tenant_id = v."tenantId"
                  AND (pn.variant_id = v.id OR (pn.variant_id IS NULL AND pn.product_id = v."productId"))
                  AND pn.normalized_value LIKE '%' || ${normalizedPart} || '%'
              )
            )
          )
        ORDER BY v."createdAt" DESC, v.id ASC
        LIMIT ${options.limit}
        OFFSET ${offset}
      `;

      // createdAt is immutable and id unique, so offset traversal is stable
      // and deterministic; the window total is authoritative within this
      // transaction snapshot.
      const total = rows.length > 0 ? Number(rows[0].totalCount) : 0;
      // When the page window overshoots the result set the windowed count is
      // absent, so the total comes from an identical filtered count query.
      const emptyTotal =
        rows.length === 0
          ? Number(
              (
                await tx.$queryRaw<Array<{ count: bigint }>>`
                  SELECT COUNT(*) AS count
                  FROM "Variant" v
                  INNER JOIN "Product" p ON p.id = v."productId" AND p."tenantId" = v."tenantId"
                  LEFT JOIN inventory_items ii
                    ON ii.tenant_id = v."tenantId"
                   AND ii.catalog_variant_id = v.id
                  WHERE v."tenantId" = ${tenantId}
                    AND ii.id IS NULL
                    AND (
                      ${search}::text IS NULL
                      OR v.sku ILIKE '%' || ${search} || '%'
                      OR v.name ILIKE '%' || ${search} || '%'
                      OR p.name ILIKE '%' || ${search} || '%'
                      OR (
                        ${normalizedPart}::text IS NOT NULL
                        AND EXISTS (
                          SELECT 1 FROM part_numbers pn
                          WHERE pn.tenant_id = v."tenantId"
                            AND (pn.variant_id = v.id OR (pn.variant_id IS NULL AND pn.product_id = v."productId"))
                            AND pn.normalized_value LIKE '%' || ${normalizedPart} || '%'
                        )
                      )
                    )
                `
              )[0]?.count ?? 0,
            )
          : total;

      return {
        items: rows.map(
          (row: {
            catalogVariantId: string;
            productId: string;
            productName: string;
            variantName: string;
            sku: string;
            createdAt: Date;
          }) => ({
            catalogVariantId: row.catalogVariantId,
            productId: row.productId,
            productName: row.productName,
            variantName: row.variantName,
            sku: row.sku,
            createdAt: row.createdAt.toISOString(),
          }),
        ),
        total: rows.length > 0 ? total : emptyTotal,
      };
    });
  }

  /**
   * Lists tenant inventory rows enriched with the catalog product and variant labels
   * required by merchant inventory management. Catalog remains a loose reference;
   * this is a read-time projection, not a foreign-key coupling or write-through.
   */
  async listOperationalByTenant(
    tenantId: string,
    context: RequestContext,
    options: {
      search?: string;
      page: number;
      limit: number;
      sellableOnly?: boolean;
      /**
       * Restricts to rows with positive sellable availability
       * (on_hand - reserved - allocated > 0). Prisma filters cannot express
       * a multi-column arithmetic predicate, so this flag resolves the page
       * and total through a typed raw id query inside the same RLS
       * transaction, keeping server-side counts authoritative.
       */
      inStockOnly?: boolean;
      catalogVariantId?: string;
    },
  ) {
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const client = txUnknown as any;
      const search = options.search?.trim();
      let searchVariantIds: string[] | undefined = undefined;
      if (search) {
        const normalizedPart = normalizePartNumber(search);
        const matchingVariants = await (client as any).variant.findMany({
          where: {
            tenantId,
            OR: [
              { sku: { contains: search, mode: 'insensitive' } },
              { name: { contains: search, mode: 'insensitive' } },
              { product: { name: { contains: search, mode: 'insensitive' } } },
              ...(normalizedPart
                ? [
                    {
                      partNumbers: {
                        some: { normalizedValue: { contains: normalizedPart } },
                      },
                    },
                    {
                      product: {
                        partNumbers: {
                          some: {
                            variantId: null,
                            normalizedValue: { contains: normalizedPart },
                          },
                        },
                      },
                    },
                  ]
                : []),
            ],
          },
          select: { id: true },
        });
        const matchedIds = matchingVariants.map((variant: { id: string }) => variant.id);
        if (matchedIds.length === 0) {
          return { items: [], total: 0, page: options.page, limit: options.limit };
        }
        searchVariantIds = matchedIds;
      }

      const where: Record<string, unknown> = { tenantId };
      if (searchVariantIds) where['catalogVariantId'] = { in: searchVariantIds };
      if (options.catalogVariantId) where['catalogVariantId'] = options.catalogVariantId;
      if (options.sellableOnly) {
        where['isActive'] = true;
        where['isSellable'] = true;
      }

      let rows: any[];
      let total: number;
      if (options.inStockOnly) {
        // available = on_hand - reserved - allocated must stay positive.
        // The page and total resolve through the same RLS transaction so
        // tenant isolation and snapshot consistency are unchanged.
        const conditions = [
          Prisma.sql`tenant_id = ${tenantId}`,
          Prisma.sql`on_hand_quantity - reserved_quantity - allocated_quantity > 0`,
        ];
        if (options.sellableOnly) {
          conditions.push(Prisma.sql`is_active AND is_sellable`);
        }
        if (options.catalogVariantId) {
          conditions.push(Prisma.sql`catalog_variant_id = ${options.catalogVariantId}`);
        }
        if (searchVariantIds) {
          conditions.push(
            Prisma.sql`catalog_variant_id IN (${Prisma.join(
              searchVariantIds.map((id) => Prisma.sql`${id}`),
            )})`,
          );
        }
        const whereSql = Prisma.join(conditions, ' AND ');
        const pageIds = await client.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM inventory_items
          WHERE ${whereSql}
          ORDER BY created_at DESC, id ASC
          LIMIT ${options.limit} OFFSET ${(options.page - 1) * options.limit}
        `;
        const totals = await client.$queryRaw<Array<{ total: number }>>`
          SELECT count(*)::int AS total FROM inventory_items WHERE ${whereSql}
        `;
        total = totals[0]?.total ?? 0;
        const orderedIds = (pageIds as Array<{ id: string }>).map((row: { id: string }) => row.id);
        const unordered = orderedIds.length
          ? await client.inventoryItem.findMany({ where: { id: { in: orderedIds } } })
          : [];
        const byId = new Map(unordered.map((row: any) => [row.id, row]));
        rows = orderedIds.map((id: string) => byId.get(id)).filter(Boolean);
      } else {
        rows = await client.inventoryItem.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (options.page - 1) * options.limit,
          take: options.limit,
        });
        total = await client.inventoryItem.count({ where });
      }

      const variantIds: string[] = rows.map((row: any) => row.catalogVariantId);
      const variants = variantIds.length
        ? await (client as any).variant.findMany({
            where: { tenantId, id: { in: variantIds } },
            include: { product: true },
          })
        : [];
      const variantsById = new Map<string, any>(
        variants.map((variant: any) => [variant.id, variant]),
      );

      const latestCountsByVariant = new Map<
        string,
        {
          countedQuantity: number;
          discrepancy: number;
          committedShortfall: number;
          createdAt: Date;
        }
      >();
      if (variantIds.length) {
        const variantValues = Prisma.join(
          variantIds.map((variantId) => Prisma.sql`(${variantId})`),
        );
        const countRows = await client.$queryRaw<
          Array<{
            catalog_variant_id: string;
            counted_quantity: number;
            discrepancy: number;
            committed_shortfall: number;
            created_at: Date;
          }>
        >`
          SELECT
            latest.catalog_variant_id,
            latest.counted_quantity,
            latest.discrepancy,
            latest.committed_shortfall,
            latest.created_at
          FROM (VALUES ${variantValues}) AS page_variants(catalog_variant_id)
          CROSS JOIN LATERAL (
            SELECT
              counts.catalog_variant_id,
              counts.counted_quantity,
              counts.discrepancy,
              counts.committed_shortfall,
              counts.created_at
            FROM inventory_stock_counts AS counts
            WHERE counts.tenant_id = ${tenantId}
              AND counts.catalog_variant_id = page_variants.catalog_variant_id
            ORDER BY counts.created_at DESC, counts.id DESC
            LIMIT 1
          ) AS latest
        `;
        for (const count of countRows) {
          latestCountsByVariant.set(count.catalog_variant_id, {
            countedQuantity: count.counted_quantity,
            discrepancy: count.discrepancy,
            committedShortfall: count.committed_shortfall,
            createdAt: count.created_at,
          });
        }
      }

      const items = rows.flatMap((row: any) => {
        const variant = variantsById.get(row.catalogVariantId);
        if (!variant?.product) return [];
        const available = row.onHandQuantity - row.reservedQuantity - row.allocatedQuantity;
        const latestCount = latestCountsByVariant.get(row.catalogVariantId);
        return [
          {
            inventoryId: row.id,
            catalogVariantId: row.catalogVariantId,
            productId: variant.productId,
            productName: variant.product.name,
            variantName: variant.name,
            sku: variant.sku,
            quantities: {
              onHand: row.onHandQuantity,
              reserved: row.reservedQuantity,
              allocated: row.allocatedQuantity,
              available,
            },
            status: {
              isActive: row.isActive,
              isSellable: row.isSellable,
              lowStockThreshold: row.lowStockThreshold ?? null,
            },
            physicalVerification: {
              lastVerifiedAt: latestCount ? latestCount.createdAt.toISOString() : null,
              lastCountedQuantity: latestCount?.countedQuantity ?? null,
              lastDiscrepancy: latestCount?.discrepancy ?? null,
              lastCommittedShortfall: latestCount?.committedShortfall ?? null,
            },
            updatedAt: row.updatedAt.toISOString(),
          },
        ];
      });

      return {
        items,
        total,
        page: options.page,
        limit: options.limit,
      };
    });
  }

  /**
   * Gets detailed inventory with stock movements (tenant-scoped).
   *
   * @param tenantId - Tenant identifier (REQUIRED)
   * @param catalogVariantId - Catalog variant identifier
   * @param context - Request context for tenant verification
   * @returns Detailed inventory with movements
   */
  async getDetailed(tenantId: string, catalogVariantId: string, context: RequestContext) {
    // ZERO TRUST: Verify tenant context matches request
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }

    this.logger.log(`Getting detailed inventory: tenant=${tenantId}, variant=${catalogVariantId}`);

    const inventory = await this.prisma.db.inventoryItem.findFirst({
      where: {
        tenantId, // HARD REQUIREMENT
        catalogVariantId,
      },
      include: {
        stockMovements: {
          where: {
            tenantId, // ALSO REQUIRED in nested query
          },
          orderBy: {
            createdAt: 'desc',
          },
          take: 50, // Limit recent movements
        },
      },
    });

    if (!inventory) {
      throw new ConflictException(
        `Inventory not found for tenant=${tenantId}, variant=${catalogVariantId}`,
      );
    }

    return inventory;
  }

  // Helper methods

  private async installAuditContext(
    tx: any,
    reason: string | undefined,
    referenceId: string | undefined,
    metadata: Record<string, any> | undefined,
    context: RequestContext,
    movementId: string,
  ): Promise<void> {
    const initiatedBy = this.extractInitiator(context);
    await tx.$executeRaw`SELECT set_config('app.audit_reason', ${reason || 'Inventory mutation'}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_identity_id', ${initiatedBy}, true)`;

    const auditMetadata = Object.fromEntries(
      Object.entries({
        correlationId: context.correlationId,
        movementId,
        referenceId,
        reasonCode: metadata?.reasonCode,
        notes: metadata?.notes,
      }).filter(([, value]) => value !== undefined && value !== null && value !== ''),
    );
    const serializedMetadata = JSON.stringify(auditMetadata);
    await tx.$executeRaw`SELECT set_config('app.audit_metadata', ${serializedMetadata}, true)`;
  }

  private calculateQuantityChange(current: InventoryItem, updated: InventoryItem): number {
    const currentTotal = current.onHandQuantity;
    const updatedTotal = updated.onHandQuantity;
    return updatedTotal - currentTotal;
  }

  private determineMovementType(
    updates: {
      onHandQuantity?: number;
      reservedQuantity?: number;
      allocatedQuantity?: number;
    },
    quantityChange: number,
  ): string {
    if (updates.onHandQuantity !== undefined) {
      return quantityChange >= 0 ? StockMovementType.INCREASE : StockMovementType.DECREASE;
    }
    if (updates.reservedQuantity !== undefined) {
      return updates.reservedQuantity > 0
        ? StockMovementType.RESERVATION
        : StockMovementType.RELEASE;
    }
    if (updates.allocatedQuantity !== undefined) {
      return updates.allocatedQuantity > 0
        ? StockMovementType.ALLOCATION
        : StockMovementType.DEALLOCATION;
    }
    return StockMovementType.ADJUSTMENT;
  }

  private extractInitiator(context: RequestContext): string {
    if (context.actor?.kind === 'tenant' || context.actor?.kind === 'platform') {
      return context.actor.userId;
    }
    return 'system';
  }
}
