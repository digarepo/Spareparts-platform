import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  RecordInventoryStockCountRequestSchema,
  RecordPhysicalSaleRequestSchema,
  ReversePhysicalSaleRequestSchema,
  type InventoryStockCountListResponse,
  type PhysicalInventorySaleListResponse,
  type RecordInventoryStockCountResponse,
  type RecordPhysicalSaleResponse,
  type RequestContext,
} from '@spareparts/contracts';

import { ActiveTenantGuard } from '../../auth/guards/active-tenant.guard';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { getRequestContext } from '../../infrastructure/request-context';
import { PhysicalInventoryService } from './services/commands/physical-inventory.service';

/**
 * Tenant operational API for physical inventory sales and stock counts.
 *
 * @remarks
 * These routes record inventory evidence only. They do not create orders,
 * payment obligations, tender records, fiscal documents, or POS state.
 */
@ApiTags('inventory')
@Controller('inventory')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
@ApiBearerAuth()
export class PhysicalInventoryController {
  constructor(private readonly physicalInventoryService: PhysicalInventoryService) {}

  @Post('physical-sales')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Record physical in-store sale',
    description: 'Record an immediate walk-in inventory sale with operation-id replay protection',
  })
  async recordPhysicalSale(
    @Body() body: unknown,
  ): Promise<
    RecordPhysicalSaleResponse & { auditReference: string; correlationReference: string }
  > {
    const context = this.requireTenantContext();
    const input = RecordPhysicalSaleRequestSchema.parse(body ?? {});
    const result = await this.physicalInventoryService.recordPhysicalSale(input, context);
    const { auditEventId, ...response } = result;
    return {
      ...response,
      auditReference: auditEventId,
      correlationReference: context.correlationId,
    };
  }

  @Get('physical-sales')
  @Scopes('tenant')
  @RequiresPermission('view:inventory')
  @ApiOperation({
    summary: 'List physical sale movements',
    description: 'List recent walk-in sale movements and linked reversal state',
  })
  @ApiQuery({ name: 'catalogVariantId', required: true })
  @ApiQuery({ name: 'limit', required: false, description: 'Maximum movements, 1 to 50' })
  async listPhysicalSales(
    @Query('catalogVariantId') catalogVariantId?: string,
    @Query('limit') limit?: string,
  ): Promise<PhysicalInventorySaleListResponse> {
    const context = this.requireTenantContext();
    return this.physicalInventoryService.listPhysicalSales(context, {
      catalogVariantId: catalogVariantId ?? '',
      ...(limit !== undefined ? { limit: this.boundedLimit(limit) } : {}),
    });
  }

  @Post('physical-sales/:saleMovementId/reversal')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reverse physical in-store sale',
    description:
      'Record a linked compensating inventory movement without deleting the original sale evidence',
  })
  async reversePhysicalSale(
    @Param('saleMovementId') saleMovementId: string,
    @Body() body: unknown,
  ): Promise<
    RecordPhysicalSaleResponse & { auditReference: string; correlationReference: string }
  > {
    const context = this.requireTenantContext();
    const input = ReversePhysicalSaleRequestSchema.parse(body ?? {});
    const result = await this.physicalInventoryService.reversePhysicalSale(
      saleMovementId,
      input,
      context,
    );
    const { auditEventId, ...response } = result;
    return {
      ...response,
      auditReference: auditEventId,
      correlationReference: context.correlationId,
    };
  }

  @Post('stock-counts')
  @Scopes('tenant')
  @RequiresPermission('act:inventory')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Record physical stock count',
    description:
      'Record append-only physical verification evidence without changing quantity authority',
  })
  async recordInventoryStockCount(
    @Body() body: unknown,
  ): Promise<
    RecordInventoryStockCountResponse & { auditReference: string; correlationReference: string }
  > {
    const context = this.requireTenantContext();
    const input = RecordInventoryStockCountRequestSchema.parse(body ?? {});
    const result = await this.physicalInventoryService.recordInventoryStockCount(input, context);
    return {
      ...result,
      auditReference: result.count.id,
      correlationReference: context.correlationId,
    };
  }

  @Get('stock-counts')
  @Scopes('tenant')
  @RequiresPermission('view:inventory')
  @ApiOperation({
    summary: 'List physical stock counts',
    description: 'List recent physical verification evidence and committed-stock shortfalls',
  })
  @ApiQuery({ name: 'catalogVariantId', required: true })
  @ApiQuery({ name: 'limit', required: false, description: 'Maximum counts, 1 to 50' })
  async listInventoryStockCounts(
    @Query('catalogVariantId') catalogVariantId?: string,
    @Query('limit') limit?: string,
  ): Promise<InventoryStockCountListResponse> {
    const context = this.requireTenantContext();
    return this.physicalInventoryService.listInventoryStockCounts(context, {
      catalogVariantId: catalogVariantId ?? '',
      ...(limit !== undefined ? { limit: this.boundedLimit(limit) } : {}),
    });
  }

  private boundedLimit(value: string): number {
    return Math.min(50, Math.max(1, Number.parseInt(value, 10) || 20));
  }

  private requireTenantContext(): RequestContext {
    const context: RequestContext = getRequestContext();
    if (!context.tenantId) {
      throw new UnauthorizedException('Tenant context is required');
    }
    return context;
  }
}
