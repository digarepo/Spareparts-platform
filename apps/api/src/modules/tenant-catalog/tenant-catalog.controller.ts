import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestContext } from '@spareparts/contracts';

import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';

import { TenantCatalogService } from './tenant-catalog.service';
import {
  TenantProductCreateInputSchema,
  TenantProductListQuerySchema,
  TenantProductUpdateInputSchema,
} from './tenant-catalog.validation';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new Error('Authentication context is required');
  }
  return request.auth;
}

/**
 * Tenant catalog surface: product list, detail, and governed edits.
 *
 * @remarks Reads require `view:catalog`; mutations require `act:catalog` in
 * the tenant scope. All data stays inside the caller's tenant boundary.
 */
@Controller('tenant/catalog')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class TenantCatalogController {
  constructor(private readonly service: TenantCatalogService) {}

  @Get('products')
  @Scopes('tenant')
  @RequiresPermission('view:catalog')
  async listProducts(@Query() query: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listProducts(
      TenantProductListQuerySchema.parse(query),
      requireAuth(request),
    );
  }

  @Post('products')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async createProduct(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() requestContext: RequestContext,
  ) {
    return await this.service.createProduct(
      TenantProductCreateInputSchema.parse(body),
      requireAuth(request),
      requestContext.correlationId,
    );
  }

  @Get('products/:productId')
  @Scopes('tenant')
  @RequiresPermission('view:catalog')
  async getProduct(
    @Param('productId') productId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.getProduct(productId, requireAuth(request));
  }

  @Patch('products/:productId')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async updateProduct(
    @Param('productId') productId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() requestContext: RequestContext,
  ) {
    return await this.service.updateProduct(
      productId,
      TenantProductUpdateInputSchema.parse(body),
      requireAuth(request),
      requestContext.correlationId,
    );
  }
}
