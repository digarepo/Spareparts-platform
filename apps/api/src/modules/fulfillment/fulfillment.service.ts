import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AppendTrackingEventRequestSchema,
  TenantFulfillmentListResponseSchema,
  type TenantFulfillmentListResponse,
  CreateFulfillmentRequestSchema,
  CreateShipmentRequestSchema,
  FulfillmentViewSchema,
  RecordDeliveryConfirmationRequestSchema,
  RecordShipmentReturnRequestSchema,
  ShipmentTrackingViewSchema,
  ShipmentViewSchema,
  TransitionFulfillmentRequestSchema,
  TransitionShipmentRequestSchema,
  type FulfillmentView,
  type ShipmentTrackingView,
  type ShipmentView,
} from '@spareparts/contracts/fulfillment-delivery';
import {
  FulfillmentRepository,
  type StoredFulfillment,
  type StoredShipment,
} from './fulfillment.repository';

/** Application service exposing explicit tenant logistics operations. */
@Injectable()
export class FulfillmentService {
  constructor(private readonly repository: FulfillmentRepository) {}

  /** Paginated, privacy-safe tenant fulfillment list. */
  async listTenantFulfillments(
    tenantId: string,
    options: { status?: string; search?: string; page?: number; limit?: number },
  ): Promise<TenantFulfillmentListResponse> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(100, Math.max(1, options.limit ?? 20));
    const result = await this.repository.listTenantFulfillmentsPaginated(tenantId, {
      status: options.status,
      search: options.search,
      page,
      limit,
    });
    return TenantFulfillmentListResponseSchema.parse({
      fulfillments: result.rows.map((row) => ({
        id: row.id,
        orderId: row.orderId,
        method: row.fulfillmentMethod,
        status: row.status,
        itemCount: row.itemCount,
        totalUnits: row.totalUnits,
        firstLine: row.firstLine,
        orderFulfillmentCount: row.orderFulfillmentCount,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
      pagination: { page, limit, total: result.total, totalPages: Math.ceil(result.total / limit) },
    });
  }

  async listFulfillments(): Promise<FulfillmentView[]> {
    return (await this.repository.listFulfillments()).map((row) => this.toFulfillmentView(row));
  }

  async getFulfillment(id: string): Promise<FulfillmentView> {
    const fulfillment = await this.repository.findFulfillment(id);
    if (!fulfillment) throw new NotFoundException('Fulfillment not found or access denied');
    return this.toFulfillmentView(fulfillment);
  }

  async createFulfillment(input: {
    tenantId: string;
    actorId: string;
    body: unknown;
  }): Promise<FulfillmentView> {
    const request = CreateFulfillmentRequestSchema.parse(input.body);
    try {
      const created = await this.repository.createFulfillment({
        tenantId: input.tenantId,
        actorId: input.actorId,
        request,
      });
      return this.toFulfillmentView(created);
    } catch (error) {
      this.throwMappedError(error);
    }
  }

  async transitionFulfillment(input: {
    id: string;
    actorId: string;
    body: unknown;
  }): Promise<FulfillmentView> {
    const request = TransitionFulfillmentRequestSchema.parse(input.body);
    try {
      const updated = await this.repository.transitionFulfillment({
        id: input.id,
        status: request.status,
        actorId: input.actorId,
        reason: request.reason,
      });
      if (!updated) throw new NotFoundException('Fulfillment not found or access denied');
      return this.toFulfillmentView(updated);
    } catch (error) {
      this.throwMappedError(error);
    }
  }

  async listShipments(fulfillmentId?: string): Promise<ShipmentView[]> {
    return (await this.repository.listShipments(undefined, fulfillmentId)).map((row) =>
      this.toShipmentView(row),
    );
  }

  async getShipment(id: string): Promise<ShipmentView> {
    const shipment = await this.repository.findShipment(id);
    if (!shipment) throw new NotFoundException('Shipment not found or access denied');
    return this.toShipmentView(shipment);
  }

  async createShipment(input: {
    tenantId: string;
    actorId: string;
    body: unknown;
  }): Promise<ShipmentView> {
    const request = CreateShipmentRequestSchema.parse(input.body);
    try {
      const created = await this.repository.createShipment({
        tenantId: input.tenantId,
        actorId: input.actorId,
        request,
      });
      return this.toShipmentView(created);
    } catch (error) {
      this.throwMappedError(error);
    }
  }

  async transitionShipment(input: {
    id: string;
    actorId: string;
    body: unknown;
  }): Promise<ShipmentView> {
    const request = TransitionShipmentRequestSchema.parse(input.body);
    try {
      const updated = await this.repository.transitionShipment({
        id: input.id,
        status: request.status,
        actorId: input.actorId,
        reason: request.reason,
      });
      if (!updated) throw new NotFoundException('Shipment not found or access denied');
      return this.toShipmentView(updated);
    } catch (error) {
      this.throwMappedError(error);
    }
  }

  async appendTrackingEvent(input: {
    shipmentId: string;
    actorId: string;
    body: unknown;
  }): Promise<ShipmentTrackingView> {
    const request = AppendTrackingEventRequestSchema.parse(input.body);
    const created = await this.repository.appendTrackingEvent({
      shipmentId: input.shipmentId,
      actorId: input.actorId,
      request,
    });
    if (!created) throw new NotFoundException('Shipment not found or access denied');
    return this.getTracking(input.shipmentId);
  }

  async getTracking(shipmentId: string): Promise<ShipmentTrackingView> {
    const tracking = await this.repository.getTracking(shipmentId);
    if (tracking.events.length === 0 && !tracking.deliveryConfirmation) {
      throw new NotFoundException('Shipment tracking not found or access denied');
    }
    return ShipmentTrackingViewSchema.parse({
      shipmentId,
      events: tracking.events.map((event) => ({
        id: event.id,
        shipmentId: event.shipmentId,
        eventType: event.eventType,
        eventTime: event.eventTime.toISOString(),
        location: event.location ?? undefined,
        description: event.description ?? undefined,
        recordedAt: event.recordedAt.toISOString(),
      })),
      deliveryConfirmation: tracking.deliveryConfirmation
        ? {
            id: tracking.deliveryConfirmation.id,
            shipmentId: tracking.deliveryConfirmation.shipmentId,
            deliveredAt: tracking.deliveryConfirmation.deliveredAt.toISOString(),
            recipientName: tracking.deliveryConfirmation.recipientName ?? undefined,
            proofOfDelivery:
              (tracking.deliveryConfirmation.proofOfDelivery as Record<string, unknown> | null) ??
              undefined,
            createdAt: tracking.deliveryConfirmation.createdAt.toISOString(),
          }
        : undefined,
    });
  }

  async recordDeliveryConfirmation(input: {
    shipmentId: string;
    actorId: string;
    body: unknown;
  }): Promise<ShipmentTrackingView> {
    const request = RecordDeliveryConfirmationRequestSchema.parse(input.body);
    try {
      const created = await this.repository.recordDeliveryConfirmation({
        shipmentId: input.shipmentId,
        actorId: input.actorId,
        request,
      });
      if (!created) throw new NotFoundException('Shipment not found or access denied');
      return this.getTracking(input.shipmentId);
    } catch (error) {
      this.throwMappedError(error);
    }
  }

  async recordShipmentReturn(input: {
    tenantId: string;
    shipmentId: string;
    actorId: string;
    body: unknown;
  }): Promise<ShipmentView> {
    const request = RecordShipmentReturnRequestSchema.parse(input.body);
    try {
      const updated = await this.repository.recordShipmentReturn({
        tenantId: input.tenantId,
        actorId: input.actorId,
        shipmentId: input.shipmentId,
        request,
      });
      if (!updated) throw new NotFoundException('Shipment not found or access denied');
      return this.toShipmentView(updated);
    } catch (error) {
      this.throwMappedError(error);
    }
  }

  private toFulfillmentView(row: StoredFulfillment): FulfillmentView {
    return FulfillmentViewSchema.parse({
      id: row.id,
      tenantId: row.tenantId,
      orderId: row.orderId,
      method: row.fulfillmentMethod,
      status: row.status,
      items: row.items.map((item) => ({
        id: item.id,
        orderItemId: item.orderItemId,
        quantity: item.quantity,
        createdAt: item.createdAt.toISOString(),
      })),
      statusHistory: row.statusHistory.map((event) => ({
        id: event.id,
        fromStatus: event.fromStatus ?? undefined,
        toStatus: event.toStatus,
        actorId: event.actorId ?? undefined,
        actorType: event.actorType,
        reason: event.reason ?? undefined,
        occurredAt: event.occurredAt.toISOString(),
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  }

  private toShipmentView(row: StoredShipment): ShipmentView {
    return ShipmentViewSchema.parse({
      id: row.id,
      tenantId: row.tenantId,
      fulfillmentId: row.fulfillmentId,
      carrier: row.carrier,
      trackingNumber: row.trackingNumber ?? undefined,
      shippingService: row.shippingService ?? undefined,
      status: row.status,
      items: row.items.map((item) => ({
        id: item.id,
        fulfillmentItemId: item.fulfillmentItemId,
        quantity: item.quantity,
        returns: item.returns.map((receipt) => ({
          id: receipt.id,
          shipmentItemId: receipt.shipmentItemId,
          quantity: receipt.quantity,
          disposition: receipt.disposition,
          actorId: receipt.actorId ?? undefined,
          actorType: receipt.actorType,
          reason: receipt.reason ?? undefined,
          createdAt: receipt.createdAt.toISOString(),
        })),
        createdAt: item.createdAt.toISOString(),
      })),
      statusHistory: row.statusHistory.map((event) => ({
        id: event.id,
        fromStatus: event.fromStatus ?? undefined,
        toStatus: event.toStatus,
        actorId: event.actorId ?? undefined,
        actorType: event.actorType,
        reason: event.reason ?? undefined,
        occurredAt: event.occurredAt.toISOString(),
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  }

  private throwMappedError(error: unknown): never {
    if (error instanceof NotFoundException || error instanceof ConflictException) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'ORDER_NOT_FOUND' || message === 'FULFILLMENT_NOT_FOUND') {
      throw new NotFoundException('Order or fulfillment not found or access denied');
    }
    if (message === 'SHIPMENT_NOT_DELIVERED') {
      throw new ConflictException('Shipment must be delivered before confirmation');
    }
    if (message === 'DELIVERY_CONFIRMATION_EXISTS') {
      throw new ConflictException('Delivery confirmation already exists');
    }
    if (message === 'SHIPMENT_NOT_RETURNABLE') {
      throw new ConflictException('Returns can only be recorded on failed shipments');
    }
    if (message === 'SHIPMENT_NEVER_DISPATCHED') {
      throw new ConflictException('Returns require the shipment to have reached carrier custody');
    }
    if (message === 'SHIPMENT_RETURN_EXCEEDS_SHIPPED') {
      throw new ConflictException('Returned quantity exceeds the remaining shipped quantity');
    }
    if (message === 'SHIPMENT_RETURN_ITEM_NOT_FOUND') {
      throw new BadRequestException('Return item does not belong to this shipment');
    }
    if (message === 'FULFILLMENT_METHOD_NOT_SHIPPABLE') {
      throw new ConflictException('In-store pickup fulfillments cannot have shipments');
    }
    if (message === 'ORDER_NOT_FULFILLABLE') {
      throw new ConflictException('Order is not eligible for fulfillment in its current status');
    }
    if (message === 'FULFILLMENT_NOT_READY_FOR_SHIPMENT') {
      throw new ConflictException('Fulfillment must be packed before shipment creation');
    }
    if (message === 'FULFILLMENT_HAS_ACTIVE_SHIPMENTS') {
      throw new ConflictException('Fulfillment cannot be cancelled while active shipments exist');
    }
    if (message === 'FULFILLMENT_NOT_FULLY_DISPATCHED') {
      throw new ConflictException(
        'All quantities must be handed to the carrier before the fulfillment can complete',
      );
    }
    // Database composition guards serialize concurrent creation per order
    // line and raise plain exceptions; translate them into the same semantic
    // conflict the application-level composition validation produces.
    if (
      message.includes('fulfilled quantity cannot exceed ordered quantity') ||
      message.includes('shipped quantity cannot exceed fulfilled quantity')
    ) {
      throw new ConflictException('Requested quantity exceeds the remaining fulfillable amount');
    }
    if (message.startsWith('CONCURRENT_')) {
      throw new ConflictException(
        'Logistics state changed concurrently; retry the explicit transition',
      );
    }
    if (message.startsWith('INVALID_COMPOSITION:') || message.startsWith('INVALID_TRANSITION:')) {
      throw new ConflictException(message.split(':', 2)[1]);
    }
    if (message.startsWith('INVENTORY_') || message === 'INSUFFICIENT_RESERVED_INVENTORY') {
      throw new ConflictException('Inventory cannot be allocated for fulfillment');
    }
    throw new BadRequestException(message);
  }
}
