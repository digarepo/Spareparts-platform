import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { InventoryItem, StockMovement } from '@prisma/client';
import {
  generateULID,
  type InventoryQuantityBreakdown,
  type InventoryStockCountRecord,
  type PhysicalInventorySaleRecord,
} from '@spareparts/contracts';
import type { RequestContext } from '@spareparts/contracts';

import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { PrismaService } from '../../../prisma/prisma.service';

interface VariantLabels {
  productName: string;
  variantName: string;
  sku: string;
}

export interface PhysicalSaleMutationResult {
  duplicate: boolean;
  sale: PhysicalInventorySaleRecord;
  quantities: InventoryQuantityBreakdown;
  auditEventId: string;
}

export interface InventoryStockCountMutationResult {
  duplicate: boolean;
  count: InventoryStockCountRecord;
  quantities: InventoryQuantityBreakdown;
}

function operationEvidenceConflict(message: string): ConflictException {
  return new ConflictException({
    code: 'CONFLICT',
    message,
    details: { reason: 'operation_id_conflict' },
  });
}

/**
 * Tenant-scoped persistence for physical sales and stock-count evidence.
 *
 * @remarks
 * Physical sales are append-only stock movements. The operation row is
 * inserted and the authoritative quantity guard is applied in one RLS-bound
 * transaction; a failed availability guard therefore leaves neither stock
 * nor movement evidence behind. Corrections are separate compensating
 * movements linked by `reversalOfMovementId`, never rewrites of history.
 */
@Injectable()
export class PhysicalInventoryRepository {
  constructor(private readonly prisma: PrismaService) {}

  async recordPhysicalSale(
    tenantId: string,
    input: {
      catalogVariantId: string;
      operationId: string;
      requestFingerprint: string;
      quantity: number;
      channel: 'walk_in';
      reference: string | null;
    },
    context: RequestContext,
  ): Promise<PhysicalSaleMutationResult> {
    this.assertTenantContext(tenantId, context);

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const priorMovement = await tx.stockMovement.findFirst({
        where: { tenantId, operationId: input.operationId },
        include: { reversals: true },
      });
      if (priorMovement) {
        return this.duplicateSaleResult(tx, tenantId, input.requestFingerprint, priorMovement);
      }

      const inventoryRows = await tx.$queryRaw<Array<{ id: string; is_active: boolean }>>`
        SELECT id, is_active
        FROM inventory_items
        WHERE tenant_id = ${tenantId}
          AND catalog_variant_id = ${input.catalogVariantId}
        FOR UPDATE
      `;
      const inventory = inventoryRows[0];
      if (!inventory) {
        throw new NotFoundException('Inventory item was not found in this tenant');
      }
      if (!inventory.is_active) {
        throw new ConflictException('Inventory item is not active for physical sales');
      }

      const movementId = generateULID();
      const createdAt = new Date();
      await this.installAuditContext(
        tx,
        'Physical in-store sale',
        input.reference,
        {
          reasonCode: 'physical_sale',
          operationId: input.operationId,
          channel: input.channel,
          catalogVariantId: input.catalogVariantId,
        },
        context,
        movementId,
      );

      const inserted = await tx.stockMovement.createMany({
        data: {
          id: movementId,
          tenantId,
          inventoryId: inventory.id,
          catalogVariantId: input.catalogVariantId,
          movementType: 'decrease',
          quantity: input.quantity,
          reason: 'Physical in-store sale',
          reasonCode: 'physical_sale',
          referenceId: input.reference,
          operationId: input.operationId,
          requestFingerprint: input.requestFingerprint,
          channel: input.channel,
          initiatedBy: this.extractInitiator(context),
          createdAt,
        },
        skipDuplicates: true,
      });

      const movement = await tx.stockMovement.findFirst({
        where: { tenantId, operationId: input.operationId },
        include: { reversals: true },
      });
      if (!movement) {
        throw new ConflictException('Physical sale operation state could not be resolved');
      }
      if (movement.requestFingerprint !== input.requestFingerprint) {
        throw operationEvidenceConflict(
          'Operation ID was already used for a different physical sale',
        );
      }

      if (inserted.count === 0) {
        return this.duplicateSaleResult(tx, tenantId, input.requestFingerprint, movement);
      }

      const updatedRows = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE inventory_items
        SET on_hand_quantity = on_hand_quantity - ${input.quantity},
            updated_at = NOW()
        WHERE id = ${inventory.id}
          AND tenant_id = ${tenantId}
          AND is_active = TRUE
          AND on_hand_quantity - reserved_quantity - allocated_quantity >= ${input.quantity}
        RETURNING id
      `;
      if (updatedRows.length !== 1) {
        throw new ConflictException('Insufficient available stock for the physical sale');
      }

      const updatedInventory = await tx.inventoryItem.findUniqueOrThrow({
        where: { id: inventory.id },
      });
      const auditEventId = await this.loadAuditEventId(tx, inventory.id, movementId);
      const labels = await this.loadVariantLabels(tx, tenantId, [input.catalogVariantId]);

      return {
        duplicate: false,
        sale: this.toSaleRecord(
          movement,
          null,
          labels.get(input.catalogVariantId) ?? this.unknownLabels(),
        ),
        quantities: this.quantities(updatedInventory),
        auditEventId,
      };
    });
  }

  async reversePhysicalSale(
    tenantId: string,
    saleMovementId: string,
    input: {
      operationId: string;
      requestFingerprint: string;
      reason: string;
    },
    context: RequestContext,
  ): Promise<PhysicalSaleMutationResult> {
    this.assertTenantContext(tenantId, context);

    try {
      return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as any;
        const saleMovement = await tx.stockMovement.findFirst({
          where: { id: saleMovementId, tenantId, reasonCode: 'physical_sale' },
        });
        if (!saleMovement) {
          throw new NotFoundException('Physical sale was not found in this tenant');
        }

        const inventoryRows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM inventory_items
          WHERE id = ${saleMovement.inventoryId}
            AND tenant_id = ${tenantId}
          FOR UPDATE
        `;
        if (!inventoryRows[0]) {
          throw new ConflictException('Physical sale inventory state could not be restored');
        }

        const existingReversal = await tx.stockMovement.findFirst({
          where: { tenantId, reversalOfMovementId: saleMovement.id },
        });
        if (existingReversal) {
          if (existingReversal.operationId !== input.operationId) {
            throw new ConflictException('Physical sale has already been reversed');
          }
          if (existingReversal.requestFingerprint !== input.requestFingerprint) {
            throw operationEvidenceConflict(
              'Operation ID was already used for a different physical sale reversal',
            );
          }

          const currentInventory = await tx.inventoryItem.findUniqueOrThrow({
            where: { id: saleMovement.inventoryId },
          });
          const labels = await this.loadVariantLabels(tx, tenantId, [
            saleMovement.catalogVariantId,
          ]);
          return {
            duplicate: true,
            sale: this.toSaleRecord(
              saleMovement,
              existingReversal,
              labels.get(saleMovement.catalogVariantId) ?? this.unknownLabels(),
            ),
            quantities: this.quantities(currentInventory),
            auditEventId: await this.loadAuditEventId(
              tx,
              saleMovement.inventoryId,
              existingReversal.id,
            ),
          };
        }

        const reusedOperation = await tx.stockMovement.findFirst({
          where: { tenantId, operationId: input.operationId },
          select: { id: true },
        });
        if (reusedOperation) {
          throw operationEvidenceConflict(
            'Operation ID was already used for a different inventory operation',
          );
        }

        const reversalMovementId = generateULID();
        const createdAt = new Date();
        await this.installAuditContext(
          tx,
          input.reason,
          saleMovement.referenceId,
          {
            reasonCode: 'physical_sale_reversal',
            operationId: input.operationId,
            reversalOfMovementId: saleMovement.id,
            catalogVariantId: saleMovement.catalogVariantId,
          },
          context,
          reversalMovementId,
        );

        const reversalMovement = await tx.stockMovement.create({
          data: {
            id: reversalMovementId,
            tenantId,
            inventoryId: saleMovement.inventoryId,
            catalogVariantId: saleMovement.catalogVariantId,
            movementType: 'increase',
            quantity: saleMovement.quantity,
            reason: input.reason,
            reasonCode: 'physical_sale_reversal',
            referenceId: saleMovement.referenceId,
            operationId: input.operationId,
            requestFingerprint: input.requestFingerprint,
            channel: saleMovement.channel,
            reversalOfMovementId: saleMovement.id,
            initiatedBy: this.extractInitiator(context),
            createdAt,
          },
        });

        const updatedRows = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE inventory_items
          SET on_hand_quantity = on_hand_quantity + ${saleMovement.quantity},
              updated_at = NOW()
          WHERE id = ${saleMovement.inventoryId}
            AND tenant_id = ${tenantId}
          RETURNING id
        `;
        if (updatedRows.length !== 1) {
          throw new ConflictException('Physical sale inventory state could not be restored');
        }

        const updatedInventory = await tx.inventoryItem.findUniqueOrThrow({
          where: { id: saleMovement.inventoryId },
        });
        const auditEventId = await this.loadAuditEventId(
          tx,
          saleMovement.inventoryId,
          reversalMovementId,
        );
        const labels = await this.loadVariantLabels(tx, tenantId, [saleMovement.catalogVariantId]);

        return {
          duplicate: false,
          sale: this.toSaleRecord(
            saleMovement,
            reversalMovement,
            labels.get(saleMovement.catalogVariantId) ?? this.unknownLabels(),
          ),
          quantities: this.quantities(updatedInventory),
          auditEventId,
        };
      });
    } catch (error: any) {
      if (error?.code === 'P2002') {
        throw operationEvidenceConflict(
          'Physical sale reversal conflicts with existing operation evidence',
        );
      }
      throw error;
    }
  }

  async listPhysicalSales(
    tenantId: string,
    context: RequestContext,
    options: { catalogVariantId: string; limit: number },
  ) {
    this.assertTenantContext(tenantId, context);
    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const rows = await tx.stockMovement.findMany({
        where: {
          tenantId,
          reasonCode: 'physical_sale',
          catalogVariantId: options.catalogVariantId,
        },
        include: { reversals: true },
        orderBy: { createdAt: 'desc' },
        take: options.limit + 1,
      });
      const pageRows = rows.slice(0, options.limit);
      const labels = await this.loadVariantLabels(
        tx,
        tenantId,
        pageRows.map((row: StockMovement) => row.catalogVariantId).filter(Boolean),
      );
      return {
        items: pageRows.map((row: any) =>
          this.toSaleRecord(
            row,
            Array.isArray(row.reversals) ? (row.reversals[0] ?? null) : null,
            labels.get(row.catalogVariantId) ?? this.unknownLabels(),
          ),
        ),
        truncated: rows.length > options.limit,
      };
    });
  }

  async recordInventoryStockCount(
    tenantId: string,
    input: {
      catalogVariantId: string;
      operationId: string;
      requestFingerprint: string;
      countedQuantity: number;
      notes: string | null;
    },
    context: RequestContext,
  ): Promise<InventoryStockCountMutationResult> {
    this.assertTenantContext(tenantId, context);

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const inventoryRows = await tx.$queryRaw<
        Array<{
          id: string;
          on_hand_quantity: number;
          reserved_quantity: number;
          allocated_quantity: number;
        }>
      >`
        SELECT id, on_hand_quantity, reserved_quantity, allocated_quantity
        FROM inventory_items
        WHERE tenant_id = ${tenantId}
          AND catalog_variant_id = ${input.catalogVariantId}
        FOR UPDATE
      `;
      const inventory = inventoryRows[0];
      if (!inventory) {
        throw new NotFoundException('Inventory item was not found in this tenant');
      }

      const discrepancy = input.countedQuantity - inventory.on_hand_quantity;
      const committedShortfall = Math.max(
        inventory.reserved_quantity + inventory.allocated_quantity - input.countedQuantity,
        0,
      );
      const countId = generateULID();
      const inserted = await tx.inventoryStockCount.createMany({
        data: {
          id: countId,
          tenantId,
          inventoryId: inventory.id,
          catalogVariantId: input.catalogVariantId,
          operationId: input.operationId,
          requestFingerprint: input.requestFingerprint,
          countedQuantity: input.countedQuantity,
          systemOnHandQuantity: inventory.on_hand_quantity,
          systemReservedQuantity: inventory.reserved_quantity,
          systemAllocatedQuantity: inventory.allocated_quantity,
          discrepancy,
          committedShortfall,
          notes: input.notes,
          countedByAccountId: this.extractInitiator(context),
        },
        skipDuplicates: true,
      });

      const persisted = await tx.inventoryStockCount.findFirst({
        where: { tenantId, operationId: input.operationId },
      });
      if (!persisted) {
        throw new ConflictException('Stock count operation state could not be resolved');
      }
      if (persisted.requestFingerprint !== input.requestFingerprint) {
        throw operationEvidenceConflict(
          'Operation ID was already used for a different stock count',
        );
      }

      const labels = await this.loadVariantLabels(tx, tenantId, [input.catalogVariantId]);
      return {
        duplicate: inserted.count === 0,
        count: this.toStockCountRecord(
          persisted,
          labels.get(input.catalogVariantId) ?? this.unknownLabels(),
        ),
        quantities: {
          onHand: inventory.on_hand_quantity,
          reserved: inventory.reserved_quantity,
          allocated: inventory.allocated_quantity,
          available:
            inventory.on_hand_quantity - inventory.reserved_quantity - inventory.allocated_quantity,
        },
      };
    });
  }

  async listInventoryStockCounts(
    tenantId: string,
    context: RequestContext,
    options: { catalogVariantId: string; limit: number },
  ) {
    this.assertTenantContext(tenantId, context);
    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const rows = await tx.inventoryStockCount.findMany({
        where: {
          tenantId,
          catalogVariantId: options.catalogVariantId,
        },
        orderBy: { createdAt: 'desc' },
        take: options.limit + 1,
      });
      const pageRows = rows.slice(0, options.limit);
      const labels = await this.loadVariantLabels(
        tx,
        tenantId,
        pageRows.map((row: any) => row.catalogVariantId),
      );
      return {
        items: pageRows.map((row: any) =>
          this.toStockCountRecord(row, labels.get(row.catalogVariantId) ?? this.unknownLabels()),
        ),
        truncated: rows.length > options.limit,
      };
    });
  }

  private async duplicateSaleResult(
    tx: any,
    tenantId: string,
    requestFingerprint: string,
    movement: any,
  ): Promise<PhysicalSaleMutationResult> {
    if (movement.requestFingerprint !== requestFingerprint) {
      throw operationEvidenceConflict(
        'Operation ID was already used for a different physical sale',
      );
    }
    const currentInventory = await tx.inventoryItem.findUniqueOrThrow({
      where: { id: movement.inventoryId },
    });
    const labels = await this.loadVariantLabels(tx, tenantId, [movement.catalogVariantId]);
    const reversal = Array.isArray(movement.reversals) ? movement.reversals[0] : null;
    return {
      duplicate: true,
      sale: this.toSaleRecord(
        movement,
        reversal ?? null,
        labels.get(movement.catalogVariantId) ?? this.unknownLabels(),
      ),
      quantities: this.quantities(currentInventory),
      auditEventId: await this.loadAuditEventId(tx, movement.inventoryId, movement.id),
    };
  }

  private async loadVariantLabels(
    client: any,
    tenantId: string,
    catalogVariantIds: string[],
  ): Promise<Map<string, VariantLabels>> {
    const uniqueIds = [...new Set(catalogVariantIds.filter(Boolean))];
    const variants = uniqueIds.length
      ? await client.variant.findMany({
          where: { tenantId, id: { in: uniqueIds } },
          include: { product: true },
        })
      : [];
    return new Map(
      variants.map((variant: any) => [
        variant.id,
        {
          productName: variant.product?.name ?? 'Unknown product',
          variantName: variant.name ?? 'Unknown variant',
          sku: variant.sku ?? 'Unknown SKU',
        },
      ]),
    );
  }

  private unknownLabels(): VariantLabels {
    return { productName: 'Unknown product', variantName: 'Unknown variant', sku: 'Unknown SKU' };
  }

  private toSaleRecord(
    movement: StockMovement,
    reversal: StockMovement | null,
    labels: VariantLabels,
  ): PhysicalInventorySaleRecord {
    return {
      id: movement.id,
      operationId: movement.operationId!,
      catalogVariantId: movement.catalogVariantId!,
      productName: labels.productName,
      variantName: labels.variantName,
      sku: labels.sku,
      quantity: movement.quantity,
      channel: 'walk_in',
      reference: movement.referenceId ?? null,
      staffAccountId: movement.initiatedBy,
      status: reversal ? 'reversed' : 'completed',
      reversal: reversal
        ? {
            movementId: reversal.id,
            operationId: reversal.operationId!,
            reason: reversal.reason,
            reversedByAccountId: reversal.initiatedBy,
            createdAt: reversal.createdAt.toISOString(),
          }
        : null,
      createdAt: movement.createdAt.toISOString(),
    };
  }

  private toStockCountRecord(row: any, labels: VariantLabels): InventoryStockCountRecord {
    return {
      id: row.id,
      operationId: row.operationId,
      catalogVariantId: row.catalogVariantId,
      productName: labels.productName,
      variantName: labels.variantName,
      sku: labels.sku,
      countedQuantity: row.countedQuantity,
      systemOnHandQuantity: row.systemOnHandQuantity,
      systemReservedQuantity: row.systemReservedQuantity,
      systemAllocatedQuantity: row.systemAllocatedQuantity,
      discrepancy: row.discrepancy,
      committedShortfall: row.committedShortfall,
      notes: row.notes ?? null,
      countedByAccountId: row.countedByAccountId,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private quantities(inventory: InventoryItem): InventoryQuantityBreakdown {
    return {
      onHand: inventory.onHandQuantity,
      reserved: inventory.reservedQuantity,
      allocated: inventory.allocatedQuantity,
      available:
        inventory.onHandQuantity - inventory.reservedQuantity - inventory.allocatedQuantity,
    };
  }

  private async loadAuditEventId(
    tx: any,
    inventoryId: string,
    movementId: string,
  ): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM inventory_audit_events
      WHERE inventory_id = ${inventoryId}
        AND event_type = 'inventory_updated'
        AND metadata ->> 'movementId' = ${movementId}
      ORDER BY created_at DESC
      LIMIT 1
    `;
    if (!rows[0]?.id) {
      throw new Error('Inventory mutation audit evidence was not written');
    }
    return rows[0].id;
  }

  private async installAuditContext(
    tx: any,
    reason: string,
    referenceId: string | null,
    metadata: Record<string, unknown>,
    context: RequestContext,
    movementId: string,
  ): Promise<void> {
    const initiatedBy = this.extractInitiator(context);
    await tx.$executeRaw`SELECT set_config('app.audit_reason', ${reason}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_identity_id', ${initiatedBy}, true)`;

    const auditMetadata = Object.fromEntries(
      Object.entries({
        correlationId: context.correlationId,
        movementId,
        referenceId,
        ...metadata,
      }).filter(([, value]) => value !== undefined && value !== null && value !== ''),
    );
    const serializedMetadata = JSON.stringify(auditMetadata);
    await tx.$executeRaw`SELECT set_config('app.audit_metadata', ${serializedMetadata}, true)`;
  }

  private assertTenantContext(tenantId: string, context: RequestContext): void {
    if (!context.tenantId || context.tenantId !== tenantId) {
      throw new Error('Tenant context mismatch or missing');
    }
  }

  private extractInitiator(context: RequestContext): string {
    if (context.actor?.kind === 'tenant' || context.actor?.kind === 'platform') {
      return context.actor.userId;
    }
    return 'system';
  }
}
