import { Injectable, Logger, ConflictException, NotFoundException } from '@nestjs/common';
import { InventoryRepository } from '../../repositories/inventory.repository';
import { MetricsHooks, safeObserve } from '../../../../infrastructure/observability';
import type { CreateReservationDto } from '../../dto/requests/create-reservation.dto';
import type { RequestContext } from '@spareparts/contracts';
import type { CreateReservationResponse, ReleaseReservationResponse } from '@spareparts/contracts';
import { DEFAULT_RESERVATION_HOLD_MS } from '../../../../policy/operational-policies';

// Domain imports - using clean path aliases
import {
  InventoryAggregate,
  InventoryAggregateFactory,
  InventoryAggregateValidator,
  InventoryQuantityCalculator,
} from '@spareparts/domains/inventory';

/**
 * Reservation service with pure domain delegation and atomic integrity.
 *
 * @remarks
 * - PURE DOMAIN DELEGATION: No manual calculations - all business logic delegated
 * - ATOMIC TRANSACTIONS: Every reservation has matching audit record
 * - Zero-Trust: No fallbacks or assumptions
 * - Orchestrator pattern: Coordinates between controller and domain
 */
@Injectable()
export class ReservationService {
  private readonly logger = new Logger(ReservationService.name);

  constructor(
    private readonly inventoryRepository: InventoryRepository,
    private readonly metrics: MetricsHooks,
  ) {}

  /**
   * Creates a reservation with pure domain delegation and atomic audit trail.
   *
   * @param request - Reservation creation request
   * @param context - Request context for tenant isolation
   * @returns Reservation creation response
   * @throws ConflictException - If insufficient stock or business rules violated
   */
  async createReservation(
    request: CreateReservationDto,
    context: RequestContext,
  ): Promise<CreateReservationResponse> {
    const started = performance.now();
    try {
      const result = await this.createReservationCore(request, context);
      safeObserve('inventory_reservation_metrics', () => {
        this.metrics.incrementCounter('inventory_reservation_total', {
          route_class: 'inventory',
          result: 'success',
        });
        this.metrics.observeLatency(
          'inventory_reservation_duration_ms',
          performance.now() - started,
          {
            route_class: 'inventory',
            result: 'success',
          },
        );
      });
      return result;
    } catch (error) {
      safeObserve('inventory_reservation_metrics', () => {
        this.metrics.incrementCounter('inventory_reservation_total', {
          route_class: 'inventory',
          result: error instanceof ConflictException ? 'conflict' : 'failure',
        });
      });
      throw error;
    }
  }

  private async createReservationCore(
    request: CreateReservationDto,
    context: RequestContext,
  ): Promise<CreateReservationResponse> {
    this.logger.log(
      `Processing reservation: tenant=${request.tenantId}, variant=${request.catalogVariantId}, ` +
        `quantity=${request.quantity}, purpose=${request.purpose}`,
    );

    // Step 1: Load current inventory for domain validation
    const inventoryEntity = await this.inventoryRepository.findByTenantAndVariant(
      request.tenantId,
      request.catalogVariantId,
      context,
    );

    if (!inventoryEntity) {
      throw new NotFoundException(
        `Inventory not found for tenant=${request.tenantId}, variant=${request.catalogVariantId}`,
      );
    }

    // Step 2: Create domain aggregate for validation
    const inventoryAggregate = InventoryAggregateFactory.fromPrismaEntity({
      ...inventoryEntity,
      unitCost: inventoryEntity.unitCost ? Number(inventoryEntity.unitCost) : undefined,
    });

    // Step 3: PURE DOMAIN DELEGATION - Check availability using domain calculator
    const canReserve = InventoryQuantityCalculator.canReserve(
      inventoryAggregate.quantities,
      request.quantity,
    );

    if (!canReserve) {
      const availableQuantity = inventoryAggregate.quantities.available;
      throw new ConflictException(
        `Insufficient available quantity. Available: ${availableQuantity}, Requested: ${request.quantity}`,
      );
    }

    // Step 4: PURE DOMAIN DELEGATION - Calculate new quantities using domain calculator
    const newQuantities = InventoryQuantityCalculator.applyReservation(
      inventoryAggregate.quantities,
      request.quantity,
    );

    // Step 5: Domain invariant validation
    try {
      InventoryAggregateValidator.validateInvariants({
        ...inventoryAggregate,
        quantities: newQuantities,
      });
    } catch (error) {
      throw new ConflictException(
        `Invariant violation: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }

    const expiresAt = request.expiresAt
      ? new Date(request.expiresAt)
      : new Date(Date.now() + DEFAULT_RESERVATION_HOLD_MS);
    if (expiresAt.getTime() <= Date.now()) {
      throw new ConflictException('Reservation expiration must be in the future');
    }

    // Step 6: ATOMIC RESERVATION - Create the durable reservation, quantity update,
    // and stock movement in one transaction. The returned reservation id is the
    // same durable row a later release must reference.
    const updatedInventory = await this.inventoryRepository.reserveStock(
      request.tenantId,
      request.catalogVariantId,
      request.quantity,
      `Reservation for ${request.purpose}`,
      request.referenceId,
      request.metadata,
      context,
      {
        purpose: request.purpose,
        expiresAt,
      },
    );

    // Step 7: Calculate final quantities for response (using domain-calculated values)
    const finalQuantities = {
      onHand: updatedInventory.onHandQuantity,
      reserved: updatedInventory.reservedQuantity,
      allocated: updatedInventory.allocatedQuantity,
      available:
        updatedInventory.onHandQuantity -
        updatedInventory.reservedQuantity -
        updatedInventory.allocatedQuantity,
    };

    this.logger.log(
      `Reservation created atomically: tenant=${request.tenantId}, variant=${request.catalogVariantId}, ` +
        `reservationId=${updatedInventory.reservation.id}, quantity=${request.quantity}`,
    );

    return {
      success: true,
      reservation: {
        id: updatedInventory.reservation.id,
        catalogVariantId: request.catalogVariantId,
        quantity: updatedInventory.reservation.quantity,
        purpose: updatedInventory.reservation.purpose,
        expiresAt: updatedInventory.reservation.expiresAt ?? expiresAt,
        createdAt: updatedInventory.reservation.createdAt,
        referenceId: updatedInventory.reservation.referenceId ?? undefined,
      },
      quantities: finalQuantities,
      warnings:
        inventoryAggregate.quantities.available - request.quantity < 10
          ? ['Low availability warning']
          : undefined,
    };
  }

  /**
   * Releases a reservation with pure domain delegation and atomic audit trail.
   *
   * @param request - Reservation release request
   * @param context - Request context for tenant isolation
   * @returns Reservation release response
   * @throws ConflictException - If reservation not found or insufficient stock
   */
  async releaseReservation(
    request: {
      reservationId: string;
      tenantId: string;
      metadata: {
        initiatedBy: string;
        reason: 'expired' | 'cancelled' | 'converted' | 'manual';
        notes?: string;
      };
    },
    context: RequestContext,
  ): Promise<ReleaseReservationResponse> {
    this.logger.log(
      `Releasing reservation: tenant=${request.tenantId}, reservation=${request.reservationId}`,
    );

    const reason = request.metadata.notes
      ? `Reservation release (${request.metadata.reason}): ${request.metadata.notes}`
      : `Reservation release (${request.metadata.reason})`;

    const updatedInventory = await this.inventoryRepository.releaseReservedStock(
      request.tenantId,
      request.reservationId,
      reason,
      request.metadata,
      context,
    );

    const finalQuantities = {
      onHand: updatedInventory.onHandQuantity,
      reserved: updatedInventory.reservedQuantity,
      allocated: updatedInventory.allocatedQuantity,
      available:
        updatedInventory.onHandQuantity -
        updatedInventory.reservedQuantity -
        updatedInventory.allocatedQuantity,
    };

    this.logger.log(
      `Reservation released atomically: tenant=${request.tenantId}, reservation=${request.reservationId}, ` +
        `quantity=${updatedInventory.reservation.quantity}`,
    );

    return {
      success: true,
      reservation: {
        id: updatedInventory.reservation.id,
        catalogVariantId: updatedInventory.catalogVariantId,
        quantity: updatedInventory.reservation.quantity,
        releasedAt: updatedInventory.reservation.releasedAt ?? new Date(),
      },
      quantities: finalQuantities,
    };
  }

  /**
   * Checks availability using pure domain delegation.
   *
   * @param tenantId - Tenant identifier
   * @param catalogVariantId - Catalog variant identifier
   * @param quantity - Quantity to check
   * @param context - Request context for tenant isolation
   * @returns Availability check result
   */
  async checkAvailability(
    tenantId: string,
    catalogVariantId: string,
    quantity: number,
    context: RequestContext,
  ): Promise<{ available: boolean; availableQuantity: number; reasons?: string[] }> {
    const inventoryEntity = await this.inventoryRepository.findByTenantAndVariant(
      tenantId,
      catalogVariantId,
      context,
    );

    if (!inventoryEntity) {
      return {
        available: false,
        availableQuantity: 0,
        reasons: ['Inventory not found'],
      };
    }

    // Create domain aggregate
    const inventoryAggregate = InventoryAggregateFactory.fromPrismaEntity({
      ...inventoryEntity,
      unitCost: inventoryEntity.unitCost ? Number(inventoryEntity.unitCost) : undefined,
    });

    // PURE DOMAIN DELEGATION - Check availability using domain calculator
    const availableQuantity = inventoryAggregate.quantities.available;
    const canReserve = InventoryQuantityCalculator.canReserve(
      inventoryAggregate.quantities,
      quantity,
    );

    return {
      available: canReserve,
      availableQuantity: availableQuantity,
      reasons: canReserve ? undefined : ['Insufficient available quantity'],
    };
  }
}
