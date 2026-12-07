import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestContext } from '@spareparts/contracts';
import {
  FitmentEdgeDeclareRequestSchema,
  PartNumberDeclareRequestSchema,
} from '@spareparts/contracts';

import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { ActiveTenantGuard } from '../../auth/guards/active-tenant.guard';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';

import { FitmentService } from './fitment.service';

function requireTenantAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'tenant') {
    throw new ForbiddenException('Tenant catalog context is unavailable');
  }
  return request.auth;
}

/**
 * Merchant fitment and part-number declaration surfaces (Domain AO).
 *
 * @remarks Every write is an accountable assertion: the service stamps the
 * declaring identity, and mutations return catalog audit and correlation
 * references consistent with catalog governance. Tenant isolation is
 * enforced at the RLS boundary; these endpoints never accept a tenant id.
 */
@Controller('catalog/products/:productId')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
export class TenantFitmentController {
  constructor(private readonly fitmentService: FitmentService) {}

  @Get('fitment')
  @Scopes('tenant')
  @RequiresPermission('view:catalog')
  async listEdges(@Param('productId') productId: string) {
    return await this.fitmentService.listTenantEdges(productId);
  }

  @Post('fitment')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async declareEdge(
    @Param('productId') productId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() ctx: RequestContext,
  ) {
    requireTenantAuth(request);
    const input = FitmentEdgeDeclareRequestSchema.parse(body);
    const result = await this.fitmentService.declareEdge(productId, input, ctx);
    return {
      edge: result.edge,
      auditReference: result.auditReference,
      correlationReference: ctx.correlationId,
    };
  }

  @Delete('fitment/:edgeId')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async retractEdge(
    @Param('productId') productId: string,
    @Param('edgeId') edgeId: string,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() ctx: RequestContext,
  ) {
    requireTenantAuth(request);
    const result = await this.fitmentService.retractEdge(productId, edgeId, ctx);
    return {
      edge: null,
      auditReference: result.auditReference,
      correlationReference: ctx.correlationId,
    };
  }

  @Get('part-numbers')
  @Scopes('tenant')
  @RequiresPermission('view:catalog')
  async listPartNumbers(@Param('productId') productId: string) {
    return { partNumbers: await this.fitmentService.listPartNumbers(productId) };
  }

  @Post('part-numbers')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async declarePartNumber(
    @Param('productId') productId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() ctx: RequestContext,
  ) {
    requireTenantAuth(request);
    const input = PartNumberDeclareRequestSchema.parse(body);
    const result = await this.fitmentService.declarePartNumber(productId, input, ctx);
    return {
      partNumber: result.partNumber,
      auditReference: result.auditReference,
      correlationReference: ctx.correlationId,
    };
  }

  @Delete('part-numbers/:partNumberId')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async removePartNumber(
    @Param('productId') productId: string,
    @Param('partNumberId') partNumberId: string,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() ctx: RequestContext,
  ) {
    requireTenantAuth(request);
    const result = await this.fitmentService.removePartNumber(productId, partNumberId, ctx);
    return {
      partNumber: null,
      auditReference: result.auditReference,
      correlationReference: ctx.correlationId,
    };
  }
}
