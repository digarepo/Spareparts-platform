import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import type { RequestContext } from '@spareparts/contracts';
import {
  VehicleCreateRequestSchema,
  VehicleListQuerySchema,
  VehicleUpdateRequestSchema,
} from '@spareparts/contracts';

import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';

import { FitmentService } from './fitment.service';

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
 * Platform vehicle reference governance (Domain AO).
 *
 * @remarks Vehicle definitions are shared reference data governed only here.
 * Mutations require act:fitment-reference in the durable authorization
 * context plus a mandatory reason, and emit platform audit events with
 * correlation references. Tenant actors can never write reference data at
 * the RLS boundary regardless of endpoint reachability.
 */
@Controller('admin/fitment/vehicles')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class FitmentAdminController {
  constructor(private readonly fitmentService: FitmentService) {}

  @Get()
  @Scopes('platform')
  @RequiresPermission('view:fitment-reference')
  async listVehicles(@Query() query: Record<string, string>) {
    const parsed = VehicleListQuerySchema.parse(query);
    return await this.fitmentService.listVehicles(parsed);
  }

  @Post()
  @Scopes('platform')
  @RequiresPermission('act:fitment-reference')
  async createVehicle(@Body() body: unknown, @CurrentRequest() ctx: RequestContext) {
    const { reason, rest } = extractReason(body);
    const input = VehicleCreateRequestSchema.parse(rest);
    const result = await this.fitmentService.createVehicle(input, ctx, reason);
    return {
      vehicle: result.vehicle,
      auditReference: result.auditReference,
      correlationReference: ctx.correlationId,
    };
  }

  @Patch(':vehicleId')
  @Scopes('platform')
  @RequiresPermission('act:fitment-reference')
  async updateVehicle(
    @Param('vehicleId') vehicleId: string,
    @Body() body: unknown,
    @CurrentRequest() ctx: RequestContext,
  ) {
    const { reason, rest } = extractReason(body);
    const input = VehicleUpdateRequestSchema.parse(rest);
    const result = await this.fitmentService.updateVehicle(vehicleId, input, ctx, reason);
    return {
      vehicle: result.vehicle,
      auditReference: result.auditReference,
      correlationReference: ctx.correlationId,
    };
  }
}
