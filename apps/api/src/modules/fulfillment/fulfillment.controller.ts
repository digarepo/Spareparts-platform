import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { LogisticsActorContextGuard } from './logistics-actor-context.guard';
import { FulfillmentService } from './fulfillment.service';
import type { AuthenticatedRequest } from '../../types/request.types';

/**
 * Fulfillment, shipment, tracking, and delivery-confirmation boundary.
 *
 * @remarks Tenants execute logistics; customers observe tracking/delivery only;
 * platform actors receive cross-tenant observability without operational write
 * authority. RLS remains the final isolation boundary.
 */
@ApiTags('fulfillment')
@Controller()
export class FulfillmentController {
  constructor(private readonly fulfillment: FulfillmentService) {}

  @Post('fulfillments')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant')
  createFulfillment(@Body() body: unknown, @Request() request: AuthenticatedRequest) {
    return this.fulfillment.createFulfillment({
      tenantId: this.tenantId(request),
      actorId: request.user.sub,
      body,
    });
  }

  @Get('fulfillments')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant', 'platform')
  listTenantFulfillments() {
    return this.fulfillment.listFulfillments();
  }

  @Get('fulfillments/:id')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant', 'platform')
  getTenantFulfillment(@Param('id') id: string) {
    return this.fulfillment.getFulfillment(id);
  }

  @Patch('fulfillments/:id/status')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant')
  transitionFulfillment(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.fulfillment.transitionFulfillment({ id, actorId: request.user.sub, body });
  }

  @Post('shipments')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant')
  createShipment(@Body() body: unknown, @Request() request: AuthenticatedRequest) {
    return this.fulfillment.createShipment({
      tenantId: this.tenantId(request),
      actorId: request.user.sub,
      body,
    });
  }

  @Get('shipments')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant', 'platform')
  listTenantShipments() {
    return this.fulfillment.listShipments();
  }

  @Get('shipments/:id')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant', 'platform')
  getTenantShipment(@Param('id') id: string) {
    return this.fulfillment.getShipment(id);
  }

  @Patch('shipments/:id/status')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant')
  transitionShipment(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.fulfillment.transitionShipment({ id, actorId: request.user.sub, body });
  }

  @Post('shipments/:id/tracking-events')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant')
  appendTrackingEvent(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.fulfillment.appendTrackingEvent({
      shipmentId: id,
      actorId: request.user.sub,
      body,
    });
  }

  @Get('shipments/:id/tracking')
  @UseGuards(LogisticsActorContextGuard, ScopesGuard)
  @Scopes('customer', 'tenant', 'platform')
  getTracking(@Param('id') id: string) {
    return this.fulfillment.getTracking(id);
  }

  @Post('shipments/:id/delivery-confirmation')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant')
  recordDeliveryConfirmation(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.fulfillment.recordDeliveryConfirmation({
      shipmentId: id,
      actorId: request.user.sub,
      body,
    });
  }

  private tenantId(request: AuthenticatedRequest): string {
    if (!request.user.tenantId) throw new UnauthorizedException('Tenant context is required');
    return request.user.tenantId;
  }
}
