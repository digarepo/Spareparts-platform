import {
  Controller,
  Post,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { StockAdjustmentService } from './services/commands/stock-adjustment.service';
import { ReservationService } from './services/commands/reservation.service';
import { InventoryLifecycleService } from './services/commands/inventory-lifecycle.service';
import type { CreateReservationDto } from './dto/requests/create-reservation.dto';
import type { ReleaseReservationDto } from './dto/requests/release-reservation.dto';
import type { CreateAdjustmentDto } from './dto/requests/create-adjustment.dto';
import type { SetSellabilityDto } from './dto/requests/set-sellability.dto';
import type { CreateAllocationDto } from './dto/requests/create-allocation.dto';
import type { ReverseAllocationDto } from './dto/requests/reverse-allocation.dto';
import type { InitializeInventoryDto } from './dto/requests/initialize-inventory.dto';
import type {
  CreateAllocationResponse,
  CreateReservationResponse,
  InventoryInitializationResponse,
  ReleaseReservationResponse,
  ReverseAllocationResponse,
  SetInventorySellabilityResponse,
} from '@spareparts/contracts';
import type { StockAdjustmentResponse } from '@spareparts/contracts';
import type { RequestContext } from '@spareparts/contracts';
import { getRequestContext } from '../../infrastructure/request-context';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { ActiveTenantGuard } from '../../auth/guards/active-tenant.guard';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';

/**
 * Inventory controller with Zero-Trust security and atomic integrity.
 *
 * @remarks
 * - Enforces strict tenant isolation with no fallbacks
 * - Explicit data mapping (no spread operators)
 * - Relies on global exception filters
 * - Clean imports - no unused dependencies
 */
@ApiTags('inventory')
@Controller('inventory')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
@ApiBearerAuth()
export class InventoryController {
  private readonly logger = new Logger(InventoryController.name);

  constructor(
    private readonly stockAdjustmentService: StockAdjustmentService,
    private readonly reservationService: ReservationService,
    private readonly inventoryLifecycleService: InventoryLifecycleService,
  ) {}

  /**
   * Adjusts inventory quantities with atomic operations.
   *
   * @param request - Stock adjustment request
   * @returns Stock adjustment response
   * @throws UnauthorizedException - If tenant context is missing
   * @throws ConflictException - If business rules are violated
   */
  @Post('adjust')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Adjust inventory quantities',
    description: 'Atomically adjusts inventory with proper domain validation and audit trail',
  })
  async adjustStock(
    @Body() request: CreateAdjustmentDto,
  ): Promise<StockAdjustmentResponse & { auditReference: string; correlationReference: string }> {
    // Extract tenant context from authenticated token (ZERO TRUST - no fallbacks)
    const context: RequestContext = getRequestContext();

    if (!context.tenantId) {
      throw new UnauthorizedException('Tenant context is required');
    }

    // Explicit mapping - NO SPREAD OPERATORS for security
    const secureRequest = {
      tenantId: context.tenantId, // FORCED from authenticated context
      catalogVariantId: request.catalogVariantId,
      adjustment: {
        adjustmentType: request.adjustment.adjustmentType,
        quantity: request.adjustment.quantity,
        reason: request.adjustment.reason,
        referenceId: request.adjustment.referenceId,
      },
      metadata: {
        ...request.metadata,
        initiatedBy:
          context.actor.kind === 'tenant' || context.actor.kind === 'platform'
            ? context.actor.userId
            : 'system',
      },
    };

    this.logger.log(
      `Stock adjustment requested: tenant=${context.tenantId}, variant=${secureRequest.catalogVariantId}, ` +
        `type=${secureRequest.adjustment.adjustmentType}, quantity=${secureRequest.adjustment.quantity}`,
    );

    // Process adjustment through service layer - NO TRY/CATCH (global exception filter handles it)
    const result = await this.stockAdjustmentService.adjustStock(secureRequest, context);

    this.logger.log(
      `Stock adjustment completed: tenant=${context.tenantId}, variant=${secureRequest.catalogVariantId}, ` +
        `movementId=${result.movementId}`,
    );

    return {
      ...result,
      auditReference: result.auditEventId,
      correlationReference: context.correlationId,
    };
  }

  /**
   * Creates inventory reservation with atomic availability check.
   *
   * @param request - Reservation creation request
   * @returns Reservation creation response
   * @throws UnauthorizedException - If tenant context is missing
   * @throws ConflictException - If insufficient stock available
   */
  @Post('reserve')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create inventory reservation',
    description:
      'Atomically reserves inventory with availability validation and expiration handling',
  })
  async createReservation(
    @Body() request: CreateReservationDto,
  ): Promise<CreateReservationResponse> {
    // Extract tenant context from authenticated token (ZERO TRUST - no fallbacks)
    const context: RequestContext = getRequestContext();

    if (!context.tenantId) {
      throw new UnauthorizedException('Tenant context is required');
    }

    // Explicit mapping - NO SPREAD OPERATORS for security
    const secureRequest = {
      tenantId: context.tenantId, // FORCED from authenticated context
      catalogVariantId: request.catalogVariantId,
      quantity: request.quantity,
      purpose: request.purpose,
      expiresAt: request.expiresAt,
      referenceId: request.referenceId,
      metadata: {
        ...request.metadata,
        initiatedBy:
          context.actor.kind === 'tenant' || context.actor.kind === 'platform'
            ? context.actor.userId
            : 'system',
      },
    };

    this.logger.log(
      `Reservation requested: tenant=${context.tenantId}, variant=${secureRequest.catalogVariantId}, ` +
        `quantity=${secureRequest.quantity}, purpose=${secureRequest.purpose}`,
    );

    // Process reservation through service layer - NO TRY/CATCH (global exception filter handles it)
    const result = await this.reservationService.createReservation(secureRequest, context);

    this.logger.log(
      `Reservation completed: tenant=${context.tenantId}, variant=${secureRequest.catalogVariantId}, ` +
        `reservationId=${result.reservation.id}`,
    );

    return result;
  }

  /**
   * Releases an existing reservation with atomic operations.
   *
   * @param request - Reservation release request
   * @returns Reservation release response
   * @throws UnauthorizedException - If tenant context is missing
   * @throws ConflictException - If reservation not found
   */
  @Post('release')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Release inventory reservation',
    description: 'Atomically releases reservation and updates available quantities',
  })
  async releaseReservation(
    @Body() request: ReleaseReservationDto,
  ): Promise<ReleaseReservationResponse> {
    // Extract tenant context from authenticated token (ZERO TRUST - no fallbacks)
    const context: RequestContext = getRequestContext();

    if (!context.tenantId) {
      throw new UnauthorizedException('Tenant context is required');
    }

    // Explicit mapping - NO SPREAD OPERATORS for security
    const secureRequest = {
      reservationId: request.reservationId,
      tenantId: context.tenantId, // FORCED from authenticated context
      metadata: {
        ...request.metadata,
        initiatedBy:
          context.actor.kind === 'tenant' || context.actor.kind === 'platform'
            ? context.actor.userId
            : 'system',
      },
    };

    this.logger.log(
      `Reservation release requested: tenant=${context.tenantId}, reservationId=${secureRequest.reservationId}`,
    );

    // Process release through service layer - NO TRY/CATCH (global exception filter handles it)
    const result = await this.reservationService.releaseReservation(secureRequest, context);

    this.logger.log(
      `Reservation release completed: tenant=${context.tenantId}, reservationId=${secureRequest.reservationId}`,
    );

    return result;
  }
  /** Explicitly changes the persisted sellability decision. */
  @Post('sellability')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Set inventory sellability' })
  async setSellability(
    @Body() request: SetSellabilityDto,
  ): Promise<SetInventorySellabilityResponse & { correlationReference: string }> {
    const context: RequestContext = getRequestContext();
    if (!context.tenantId) throw new UnauthorizedException('Tenant context is required');

    const secureRequest = {
      tenantId: context.tenantId,
      catalogVariantId: request.catalogVariantId,
      isSellable: request.isSellable,
      reason: request.reason,
      metadata: {
        ...request.metadata,
        initiatedBy:
          context.actor.kind === 'tenant' || context.actor.kind === 'platform'
            ? context.actor.userId
            : 'system',
      },
    };
    const result = await this.inventoryLifecycleService.setSellability(secureRequest, context);
    return { ...result, correlationReference: context.correlationId };
  }

  /** Creates a durable allocation. */
  @Post('allocate')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create inventory allocation' })
  async createAllocation(@Body() request: CreateAllocationDto): Promise<CreateAllocationResponse> {
    const context: RequestContext = getRequestContext();
    if (!context.tenantId) throw new UnauthorizedException('Tenant context is required');

    const secureRequest = {
      tenantId: context.tenantId,
      catalogVariantId: request.catalogVariantId,
      quantity: request.quantity,
      purpose: request.purpose,
      referenceId: request.referenceId,
      metadata: {
        ...request.metadata,
        initiatedBy:
          context.actor.kind === 'tenant' || context.actor.kind === 'platform'
            ? context.actor.userId
            : 'system',
      },
    };
    return this.inventoryLifecycleService.createAllocation(secureRequest, context);
  }

  /** Reverses a durable allocation as an explicit compensating action. */
  @Post('allocations/reverse')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reverse inventory allocation' })
  async reverseAllocation(
    @Body() request: ReverseAllocationDto,
  ): Promise<ReverseAllocationResponse> {
    const context: RequestContext = getRequestContext();
    if (!context.tenantId) throw new UnauthorizedException('Tenant context is required');

    const secureRequest = {
      tenantId: context.tenantId,
      allocationId: request.allocationId,
      metadata: {
        ...request.metadata,
        initiatedBy:
          context.actor.kind === 'tenant' || context.actor.kind === 'platform'
            ? context.actor.userId
            : 'system',
      },
    };
    return this.inventoryLifecycleService.reverseAllocation(secureRequest, context);
  }

  /** Explicitly starts tracking inventory for a catalog variant. */
  @Post('initialize')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Initialize inventory tracking' })
  async initializeInventory(
    @Body() request: InitializeInventoryDto,
  ): Promise<InventoryInitializationResponse & { correlationReference: string }> {
    const context: RequestContext = getRequestContext();
    if (!context.tenantId) throw new UnauthorizedException('Tenant context is required');

    const secureRequest = {
      tenantId: context.tenantId,
      catalogVariantId: request.catalogVariantId,
      openingQuantity: request.openingQuantity,
      isSellable: request.isSellable,
      lowStockThreshold: request.lowStockThreshold,
      reason: request.reason,
      referenceId: request.referenceId,
      metadata: {
        ...request.metadata,
        initiatedBy:
          context.actor.kind === 'tenant' || context.actor.kind === 'platform'
            ? context.actor.userId
            : 'system',
      },
    };
    const result = await this.inventoryLifecycleService.initializeInventory(secureRequest, context);
    return { ...result, correlationReference: context.correlationId };
  }
}
