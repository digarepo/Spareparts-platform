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
import { CustomerVehicleSaveRequestSchema } from '@spareparts/contracts';

import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';

import { FitmentService } from './fitment.service';

function requireCustomerAccount(request: Request & { auth?: AuthContext }): AuthContext {
  const auth = request.auth;
  if (!auth || auth.scope !== 'customer' || auth.tenantId) {
    throw new ForbiddenException('Customer account context is unavailable');
  }
  return auth;
}

/**
 * Customer-saved vehicle selections (Domain AO).
 *
 * @remarks Convenience state referencing shared definitions. Rows are
 * owner-only at the RLS boundary following the customer profile pattern.
 * Guest selections are browser-bound client state and never reach this
 * surface.
 */
@Controller('customer/vehicles')
@UseGuards(AuthGuard, ScopesGuard)
export class CustomerVehiclesController {
  constructor(private readonly fitmentService: FitmentService) {}

  @Get()
  @Scopes('customer')
  async list(@Req() request: Request & { auth?: AuthContext }) {
    requireCustomerAccount(request);
    return { vehicles: await this.fitmentService.listCustomerVehicles() };
  }

  @Post()
  @Scopes('customer')
  async save(@Body() body: unknown, @Req() request: Request & { auth?: AuthContext }) {
    const auth = requireCustomerAccount(request);
    const input = CustomerVehicleSaveRequestSchema.parse(body);
    return { vehicle: await this.fitmentService.saveCustomerVehicle(input, auth.accountId) };
  }

  @Delete(':customerVehicleId')
  @Scopes('customer')
  async remove(
    @Param('customerVehicleId') customerVehicleId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    requireCustomerAccount(request);
    await this.fitmentService.deleteCustomerVehicle(customerVehicleId);
    return { deleted: true };
  }
}
