import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { ActiveTenantGuard } from '../../auth/guards/active-tenant.guard';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { LogisticsActorContextGuard } from './logistics-actor-context.guard';
import { FulfillmentService } from './fulfillment.service';
import { ReceiptConfirmationService } from './receipt-confirmation.service';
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
  constructor(
    private readonly fulfillment: FulfillmentService,
    private readonly receiptConfirmations: ReceiptConfirmationService,
  ) {}

  @Post('fulfillments')
  @RequiresPermission('act:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  createFulfillment(@Body() body: unknown, @Request() request: AuthenticatedRequest) {
    return this.fulfillment.createFulfillment({
      tenantId: this.tenantId(request),
      actorId: request.user.sub,
      body,
    });
  }

  @Get('fulfillments')
  @RequiresPermission('view:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant', 'platform')
  listTenantFulfillments(
    @Request() request: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    const scope = request.user.scopes.includes('platform') ? 'platform' : 'tenant';
    if (scope === 'platform') {
      return this.fulfillment.listFulfillments();
    }
    return this.fulfillment.listTenantFulfillments(this.tenantId(request), {
      page: page ? Number.parseInt(page, 10) : undefined,
      limit: limit ? Number.parseInt(limit, 10) : undefined,
      status,
      search,
    });
  }

  @Get('fulfillments/:id')
  @RequiresPermission('view:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant', 'platform')
  getTenantFulfillment(@Param('id') id: string) {
    return this.fulfillment.getFulfillment(id);
  }

  @Patch('fulfillments/:id/status')
  @RequiresPermission('act:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  transitionFulfillment(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.fulfillment.transitionFulfillment({ id, actorId: request.user.sub, body });
  }

  @Post('shipments')
  @RequiresPermission('act:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  createShipment(@Body() body: unknown, @Request() request: AuthenticatedRequest) {
    return this.fulfillment.createShipment({
      tenantId: this.tenantId(request),
      actorId: request.user.sub,
      body,
    });
  }

  @Get('shipments')
  @RequiresPermission('view:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant', 'platform')
  listTenantShipments(@Query('fulfillmentId') fulfillmentId?: string) {
    return this.fulfillment.listShipments(fulfillmentId);
  }

  @Get('shipments/:id')
  @RequiresPermission('view:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant', 'platform')
  getTenantShipment(@Param('id') id: string) {
    return this.fulfillment.getShipment(id);
  }

  @Patch('shipments/:id/status')
  @RequiresPermission('act:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  transitionShipment(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.fulfillment.transitionShipment({ id, actorId: request.user.sub, body });
  }

  @Post('shipments/:id/returns')
  @RequiresPermission('act:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
  @Scopes('tenant')
  recordShipmentReturn(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.fulfillment.recordShipmentReturn({
      tenantId: this.tenantId(request),
      shipmentId: id,
      actorId: request.user.sub,
      body,
    });
  }

  @Post('shipments/:id/tracking-events')
  @RequiresPermission('act:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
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
  @RequiresPermission('act:fulfillment')
  @UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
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

  @Get('orders/:orderId/tracking')
  @UseGuards(LogisticsActorContextGuard, ScopesGuard)
  @Scopes('customer', 'tenant', 'platform')
  getOrderTracking(@Param('orderId') orderId: string, @Request() request: AuthenticatedRequest) {
    const actor = this.logisticsActor(request);
    return this.receiptConfirmations.getOrderTracking({
      orderId,
      actorScope: actor.scope,
      customerId: actor.scope === 'customer' ? request.user.sub : undefined,
      tenantId: actor.scope === 'tenant' ? request.user.tenantId : undefined,
    });
  }

  @Get('orders/:orderId/receipt-confirmation')
  @UseGuards(LogisticsActorContextGuard, ScopesGuard)
  @Scopes('customer', 'tenant', 'platform')
  getOrderReceiptConfirmation(
    @Param('orderId') orderId: string,
    @Request() request: AuthenticatedRequest,
  ) {
    const actor = this.logisticsActor(request);
    return this.receiptConfirmations.getReceiptConfirmation({
      orderId,
      actorScope: actor.scope,
      customerId: actor.scope === 'customer' ? request.user.sub : undefined,
      tenantId: actor.scope === 'tenant' ? request.user.tenantId : undefined,
    });
  }

  @Post('orders/:orderId/receipt-confirmation')
  @UseGuards(LogisticsActorContextGuard, ScopesGuard)
  @Scopes('customer')
  confirmOrderReceipt(
    @Param('orderId') orderId: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.receiptConfirmations.confirmReceipt({
      orderId,
      customerId: request.user.sub,
      body,
    });
  }

  private logisticsActor(request: AuthenticatedRequest): {
    scope: 'customer' | 'tenant' | 'platform';
  } {
    const scope = request.user.scopes.find((entry): entry is 'customer' | 'tenant' | 'platform' =>
      ['customer', 'tenant', 'platform'].includes(entry),
    );
    if (!scope) throw new UnauthorizedException('Customer, tenant, or platform scope is required');
    return { scope };
  }

  private tenantId(request: AuthenticatedRequest): string {
    if (!request.user.tenantId) throw new UnauthorizedException('Tenant context is required');
    return request.user.tenantId;
  }
}
