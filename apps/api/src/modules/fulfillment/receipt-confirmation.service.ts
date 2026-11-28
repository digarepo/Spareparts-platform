import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ConfirmOrderReceiptRequestSchema,
  BuyerReceiptConfirmationViewSchema,
  ConfirmOrderReceiptResponseSchema,
  OrderTrackingViewSchema,
  type BuyerReceiptConfirmationView,
  type ConfirmOrderReceiptResponse,
  type OrderTrackingView,
} from '@spareparts/contracts/fulfillment-delivery';
import { PaymentRepository } from '../payments/payment.repository';
import { PaymentsService } from '../payments/payments.service';
import { ReceiptConfirmationRepository } from './receipt-confirmation.repository';

/**
 * Coordinates buyer receipt evidence with platform-governed escrow release.
 *
 * @remarks Tenant operational completion alone never releases funds. Buyer
 * confirmation is the explicit receipt signal; this service evaluates that
 * signal under platform policy and invokes the existing platform escrow
 * resolution use case. Tenants do not gain financial control.
 */
@Injectable()
export class ReceiptConfirmationService {
  constructor(
    private readonly receipts: ReceiptConfirmationRepository,
    private readonly payments: PaymentsService,
    private readonly paymentRepository: PaymentRepository,
  ) {}

  async confirmReceipt(input: {
    orderId: string;
    customerId: string;
    body: unknown;
  }): Promise<ConfirmOrderReceiptResponse> {
    const request = ConfirmOrderReceiptRequestSchema.parse(input.body ?? {});
    let result;
    try {
      result = await this.receipts.confirmOrderReceipt({
        orderId: input.orderId,
        customerId: input.customerId,
        note: request.note,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message === 'ORDER_NOT_FOUND') {
        throw new NotFoundException('Order not found or access denied');
      }
      if (message === 'ORDER_NOT_FULLY_FULFILLED') {
        throw new ConflictException('Order is not fully fulfilled yet');
      }
      if (message === 'ORDER_OPERATIONAL_RECEIPT_INCOMPLETE') {
        throw new ConflictException('Tenant delivery or pickup handover is not complete yet');
      }
      throw error;
    }

    const escrowRelease = await this.releaseEscrowForReceipt(input.orderId, result.confirmation.id);

    return ConfirmOrderReceiptResponseSchema.parse({
      confirmation: {
        id: result.confirmation.id,
        orderId: result.confirmation.orderId,
        tenantId: result.confirmation.tenantId,
        customerId: result.confirmation.customerId,
        note: result.confirmation.note ?? undefined,
        confirmedAt: result.confirmation.confirmedAt.toISOString(),
      },
      idempotentReplay: result.idempotentReplay,
      escrowRelease,
    });
  }

  /** Returns one immutable receipt confirmation when the actor is authorized for its order. */
  async getReceiptConfirmation(input: {
    orderId: string;
    actorScope: 'customer' | 'tenant' | 'platform';
    customerId?: string;
    tenantId?: string;
  }): Promise<BuyerReceiptConfirmationView> {
    const confirmation = await this.receipts.findByOrderIdSystem(input.orderId);
    if (!confirmation)
      throw new NotFoundException('Receipt confirmation not found or access denied');
    this.assertReceiptAccess({
      actorScope: input.actorScope,
      customerId: input.customerId,
      tenantId: input.tenantId,
      orderTenantId: confirmation.tenantId,
      orderCustomerId: confirmation.customerId,
    });
    return BuyerReceiptConfirmationViewSchema.parse({
      id: confirmation.id,
      orderId: confirmation.orderId,
      tenantId: confirmation.tenantId,
      customerId: confirmation.customerId,
      note: confirmation.note ?? undefined,
      confirmedAt: confirmation.confirmedAt.toISOString(),
    });
  }

  /** Returns customer-safe order-level fulfillment, shipment, tracking, and receipt evidence. */
  async getOrderTracking(input: {
    orderId: string;
    actorScope: 'customer' | 'tenant' | 'platform';
    customerId?: string;
    tenantId?: string;
  }): Promise<OrderTrackingView> {
    const order = await this.receipts.findOrderTrackingSystem(input.orderId);
    if (!order) throw new NotFoundException('Order tracking not found or access denied');
    this.assertReceiptAccess({
      actorScope: input.actorScope,
      customerId: input.customerId,
      tenantId: input.tenantId,
      orderTenantId: order.tenantId,
      orderCustomerId: order.customerId,
    });

    return OrderTrackingViewSchema.parse({
      orderId: order.id,
      fulfillments: order.fulfillments.map((fulfillment) => ({
        id: fulfillment.id,
        method: fulfillment.fulfillmentMethod,
        status: fulfillment.status,
      })),
      shipments: order.fulfillments.flatMap((fulfillment) =>
        fulfillment.shipments.map((shipment) => ({
          id: shipment.id,
          fulfillmentId: shipment.fulfillmentId,
          carrier: shipment.carrier,
          trackingNumber: shipment.trackingNumber ?? undefined,
          shippingService: shipment.shippingService ?? undefined,
          status: shipment.status,
          events: shipment.trackingEvents.map((event) => ({
            id: event.id,
            shipmentId: event.shipmentId,
            eventType: event.eventType,
            eventTime: event.eventTime.toISOString(),
            location: event.location ?? undefined,
            description: event.description ?? undefined,
            recordedAt: event.recordedAt.toISOString(),
          })),
          deliveryConfirmation: shipment.deliveryConfirmation
            ? {
                id: shipment.deliveryConfirmation.id,
                shipmentId: shipment.deliveryConfirmation.shipmentId,
                deliveredAt: shipment.deliveryConfirmation.deliveredAt.toISOString(),
                recipientName: shipment.deliveryConfirmation.recipientName ?? undefined,
                proofOfDelivery:
                  (shipment.deliveryConfirmation.proofOfDelivery as Record<
                    string,
                    unknown
                  > | null) ?? undefined,
                createdAt: shipment.deliveryConfirmation.createdAt.toISOString(),
              }
            : undefined,
        })),
      ),
      receiptConfirmation: order.buyerReceiptConfirmation
        ? {
            id: order.buyerReceiptConfirmation.id,
            orderId: order.buyerReceiptConfirmation.orderId,
            tenantId: order.buyerReceiptConfirmation.tenantId,
            customerId: order.buyerReceiptConfirmation.customerId,
            note: order.buyerReceiptConfirmation.note ?? undefined,
            confirmedAt: order.buyerReceiptConfirmation.confirmedAt.toISOString(),
          }
        : undefined,
    });
  }

  private assertReceiptAccess(input: {
    actorScope: 'customer' | 'tenant' | 'platform';
    customerId?: string;
    tenantId?: string;
    orderTenantId?: string;
    orderCustomerId?: string;
  }): void {
    if (input.actorScope === 'platform') return;
    if (input.actorScope === 'tenant' && input.tenantId && input.tenantId === input.orderTenantId) {
      return;
    }
    if (
      input.actorScope === 'customer' &&
      input.customerId &&
      input.customerId === input.orderCustomerId
    ) {
      return;
    }
    throw new NotFoundException('Order tracking not found or access denied');
  }

  private async releaseEscrowForReceipt(
    orderId: string,
    confirmationId: string,
  ): Promise<ConfirmOrderReceiptResponse['escrowRelease']> {
    const escrow = await this.paymentRepository.findEscrowByOrderIdSystem(orderId);
    if (!escrow) return { status: 'not_found' };
    if (escrow.status === 'released') return { status: 'already_released', escrowId: escrow.id };
    if (escrow.status === 'returned') return { status: 'already_resolved', escrowId: escrow.id };

    try {
      const resolution = await this.payments.resolveEscrow({
        escrowId: escrow.id,
        action: 'release',
        actorId: 'buyer-receipt-policy',
        body: {
          reason: 'fulfillment_completed',
          idempotencyKey: `buyer-receipt-${confirmationId}`,
          note: 'Released after complete tenant handover evidence and explicit buyer receipt confirmation',
        },
      });
      return {
        status: resolution.idempotentReplay ? 'already_released' : 'released',
        escrowId: escrow.id,
      };
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      const raced = await this.paymentRepository.findEscrowByOrderIdSystem(orderId);
      if (raced?.status === 'released') {
        return { status: 'already_released', escrowId: raced.id };
      }
      return { status: 'already_resolved', escrowId: escrow.id };
    }
  }
}
