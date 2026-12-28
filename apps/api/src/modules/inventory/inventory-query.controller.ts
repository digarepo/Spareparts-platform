import { Controller, Get, Query, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  InventoryOperationalListResponse,
  InventoryUntrackedVariantsResponse,
  RequestContext,
} from '@spareparts/contracts';

import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { ActiveTenantGuard } from '../../auth/guards/active-tenant.guard';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { getRequestContext } from '../../infrastructure/request-context';
import { InventoryRepository } from './repositories/inventory.repository';

/** Tenant inventory read boundary for merchant stock management. */
@ApiTags('inventory')
@Controller('inventory')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
@ApiBearerAuth()
export class InventoryQueryController {
  constructor(private readonly inventoryRepository: InventoryRepository) {}

  @Get()
  @Scopes('tenant')
  @RequiresPermission('view:inventory')
  @ApiOperation({
    summary: 'List tenant inventory',
    description: 'Returns tenant-scoped stock rows enriched with catalog product and SKU labels.',
  })
  async listInventory(
    @Query('page') pageParam?: string,
    @Query('limit') limitParam?: string,
    @Query('search') search?: string,
    @Query('sellable') sellableParam?: string,
    @Query('in_stock') inStockParam?: string,
    @Query('variantId') variantIdParam?: string,
  ): Promise<InventoryOperationalListResponse> {
    const context: RequestContext = getRequestContext();
    if (!context.tenantId) {
      throw new UnauthorizedException('Tenant context is required');
    }

    const page = Math.max(1, Number.parseInt(pageParam ?? '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(limitParam ?? '20', 10) || 20));
    const result = await this.inventoryRepository.listOperationalByTenant(
      context.tenantId,
      context,
      {
        page,
        limit,
        search: search?.trim() || undefined,
        sellableOnly: sellableParam === 'true',
        inStockOnly: inStockParam === 'true',
        catalogVariantId: variantIdParam?.trim() || undefined,
      },
    );

    return {
      items: result.items,
      pagination: {
        page,
        limit,
        total: result.total,
        totalPages: Math.ceil(result.total / limit),
      },
    };
  }
  /** Lists catalog variants that require explicit inventory initialization. */
  @Get('untracked-variants')
  @Scopes('tenant')
  @RequiresPermission('view:inventory')
  @ApiOperation({ summary: 'List variants not yet tracked by inventory' })
  async listUntrackedVariants(
    @Query('search') search?: string,
    @Query('page') pageParam?: string,
    @Query('limit') limitParam?: string,
  ): Promise<InventoryUntrackedVariantsResponse> {
    const context: RequestContext = getRequestContext();
    if (!context.tenantId) {
      throw new UnauthorizedException('Tenant context is required');
    }

    const page = Math.max(1, Number.parseInt(pageParam ?? '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(limitParam ?? '20', 10) || 20));
    const result = await this.inventoryRepository.listUntrackedVariants(context.tenantId, context, {
      search: search?.trim() || undefined,
      page,
      limit,
    });
    return {
      items: result.items,
      pagination: {
        page,
        limit,
        total: result.total,
        totalPages: Math.ceil(result.total / limit),
      },
    };
  }
}
