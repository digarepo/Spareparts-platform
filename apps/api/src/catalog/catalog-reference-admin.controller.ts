import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import type { RequestContext } from '@spareparts/contracts';
import {
  AdminTaxonomyCreateRequestSchema,
  AdminTaxonomyUpdateRequestSchema,
} from '@spareparts/contracts';

import { AuthGuard } from '../auth/guards/auth.guard';
import { ScopesGuard } from '../auth/guards/scopes.guard';
import { Scopes } from '../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequiresPermission } from '../auth/decorators/requires-permission.decorator';
import { CurrentRequest } from '../http/decorators/tenant-context.decorator';

import { CatalogReferenceService } from './catalog-reference.service';

const reasonSchema = z.string().trim().min(1).max(500);

function extractReason(body: unknown): { reason: string; rest: unknown } {
  if (typeof body !== 'object' || body === null) {
    throw new BadRequestException('A governance reason is required');
  }
  const { reason, ...rest } = body as Record<string, unknown>;
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) {
    throw new BadRequestException('A governance reason is required');
  }
  return { reason: parsed.data, rest };
}

/**
 * Platform shared-category governance (Domain I ownership isolation).
 *
 * @remarks Shared hierarchical product categories are platform reference
 * data governed only here. Mutations require act:catalog-reference in the
 * durable authorization context plus a mandatory reason, and emit platform
 * audit events with correlation references. Tenant actors can never write
 * shared nodes at the RLS boundary regardless of endpoint reachability, and
 * this surface never reads or writes tenant-owned classifications.
 */
@Controller('admin/catalog/taxonomies')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class CatalogReferenceAdminController {
  constructor(private readonly referenceService: CatalogReferenceService) {}

  @Get()
  @Scopes('platform')
  @RequiresPermission('view:catalog-reference')
  async listTaxonomies(@CurrentRequest() ctx: RequestContext) {
    return await this.referenceService.listSharedTaxonomies(ctx);
  }

  @Post()
  @Scopes('platform')
  @RequiresPermission('act:catalog-reference')
  async createTaxonomy(@Body() body: unknown, @CurrentRequest() ctx: RequestContext) {
    const { reason, rest } = extractReason(body);
    const input = AdminTaxonomyCreateRequestSchema.parse(rest);
    const result = await this.referenceService.createSharedTaxonomy(input, ctx, reason);
    return {
      taxonomy: result.taxonomy,
      auditReference: result.auditReference,
      correlationReference: ctx.correlationId,
    };
  }

  @Patch(':taxonomyId')
  @Scopes('platform')
  @RequiresPermission('act:catalog-reference')
  async updateTaxonomy(
    @Param('taxonomyId') taxonomyId: string,
    @Body() body: unknown,
    @CurrentRequest() ctx: RequestContext,
  ) {
    const { reason, rest } = extractReason(body);
    const input = AdminTaxonomyUpdateRequestSchema.parse(rest);
    const result = await this.referenceService.updateSharedTaxonomy(taxonomyId, input, ctx, reason);
    return {
      taxonomy: result.taxonomy,
      auditReference: result.auditReference,
      correlationReference: ctx.correlationId,
    };
  }

  @Post(':taxonomyId/deactivate')
  @HttpCode(200)
  @Scopes('platform')
  @RequiresPermission('act:catalog-reference')
  async deactivateTaxonomy(
    @Param('taxonomyId') taxonomyId: string,
    @Body() body: unknown,
    @CurrentRequest() ctx: RequestContext,
  ) {
    const { reason } = extractReason(body);
    const result = await this.referenceService.deactivateSharedTaxonomy(taxonomyId, ctx, reason);
    return {
      taxonomy: result.taxonomy,
      auditReference: result.auditReference,
      correlationReference: ctx.correlationId,
    };
  }
}
