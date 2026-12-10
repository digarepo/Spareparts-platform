import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type {
  CreateAllocationRequest,
  CreateAllocationResponse,
  InventoryInitializationRequest,
  InventoryInitializationResponse,
  RequestContext,
  ReverseAllocationRequest,
  ReverseAllocationResponse,
  SetInventorySellabilityRequest,
  SetInventorySellabilityResponse,
} from '@spareparts/contracts';
import {
  InventoryAggregateFactory,
  InventoryQuantityCalculator,
} from '@spareparts/domains/inventory';
import { InventoryRepository } from '../../repositories/inventory.repository';

/** Tenant inventory lifecycle commands outside ordinary stock adjustment. */
@Injectable()
export class InventoryLifecycleService {
  private readonly logger = new Logger(InventoryLifecycleService.name);

  constructor(private readonly inventoryRepository: InventoryRepository) {}

  private quantities(inventory: {
    onHandQuantity: number;
    reservedQuantity: number;
    allocatedQuantity: number;
  }) {
    return {
      onHand: inventory.onHandQuantity,
      reserved: inventory.reservedQuantity,
      allocated: inventory.allocatedQuantity,
      available:
        inventory.onHandQuantity - inventory.reservedQuantity - inventory.allocatedQuantity,
    };
  }

  async setSellability(
    request: SetInventorySellabilityRequest,
    context: RequestContext,
  ): Promise<SetInventorySellabilityResponse> {
    const result = await this.inventoryRepository.setSellability(
      request.tenantId,
      request.catalogVariantId,
      request.isSellable,
      request.reason,
      { ...request.metadata, mutation: 'sellability' },
      context,
    );

    return {
      success: true,
      inventoryId: result.id,
      catalogVariantId: result.catalogVariantId,
      isSellable: result.isSellable,
      quantities: this.quantities(result),
      auditReference: result.auditEventId,
    };
  }

  async createAllocation(
    request: CreateAllocationRequest,
    context: RequestContext,
  ): Promise<CreateAllocationResponse> {
    const inventory = await this.inventoryRepository.findByTenantAndVariant(
      request.tenantId,
      request.catalogVariantId,
      context,
    );
    if (!inventory) {
      throw new NotFoundException(
        `Inventory not found for tenant=${request.tenantId}, variant=${request.catalogVariantId}`,
      );
    }
    const aggregate = InventoryAggregateFactory.fromPrismaEntity({
      ...inventory,
      unitCost: inventory.unitCost ? Number(inventory.unitCost) : undefined,
    });
    if (!InventoryQuantityCalculator.canAllocate(aggregate.quantities, request.quantity)) {
      throw new ConflictException(
        `Insufficient available quantity for allocation of ${request.quantity}`,
      );
    }

    const result = await this.inventoryRepository.createAllocation(
      request.tenantId,
      request.catalogVariantId,
      request.quantity,
      request.purpose,
      request.referenceId,
      request.metadata,
      context,
    );

    this.logger.log(
      `Allocation created: tenant=${request.tenantId}, allocation=${result.allocation.id}`,
    );
    return {
      success: true,
      allocation: {
        id: result.allocation.id,
        catalogVariantId: result.catalogVariantId,
        quantity: result.allocation.quantity,
        purpose: result.allocation.purpose,
        referenceId: result.allocation.referenceId,
        createdAt: result.allocation.createdAt,
      },
      quantities: this.quantities(result),
    };
  }

  async reverseAllocation(
    request: ReverseAllocationRequest,
    context: RequestContext,
  ): Promise<ReverseAllocationResponse> {
    const reason = request.metadata.notes
      ? `Allocation reversal (${request.metadata.reason}): ${request.metadata.notes}`
      : `Allocation reversal (${request.metadata.reason})`;

    const result = await this.inventoryRepository.reverseAllocation(
      request.tenantId,
      request.allocationId,
      reason,
      request.metadata,
      context,
    );

    this.logger.log(
      `Allocation reversed: tenant=${request.tenantId}, allocation=${request.allocationId}`,
    );
    return {
      success: true,
      allocation: {
        id: result.allocation.id,
        catalogVariantId: result.catalogVariantId,
        quantity: result.allocation.quantity,
        reversedAt: result.allocation.reversedAt ?? new Date(),
      },
      quantities: this.quantities(result),
    };
  }

  async initializeInventory(
    request: InventoryInitializationRequest & { tenantId: string },
    context: RequestContext,
  ): Promise<InventoryInitializationResponse> {
    const result = await this.inventoryRepository.initializeInventory(
      request.tenantId,
      request.catalogVariantId,
      {
        openingQuantity: request.openingQuantity,
        isSellable: request.isSellable,
        lowStockThreshold: request.lowStockThreshold,
        reason: request.reason,
        referenceId: request.referenceId,
        metadata: request.metadata,
      },
      context,
    );

    this.logger.log(
      `Inventory initialized: tenant=${request.tenantId}, inventory=${result.id}, variant=${request.catalogVariantId}`,
    );
    return {
      success: true,
      inventoryId: result.id,
      catalogVariantId: result.catalogVariantId,
      quantities: this.quantities(result),
      status: {
        isActive: result.isActive,
        isSellable: result.isSellable,
        lowStockThreshold: result.lowStockThreshold ?? null,
      },
      movementId: result.stockMovementId,
      auditReference: result.auditEventId,
    };
  }
}
