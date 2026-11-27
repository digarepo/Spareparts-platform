import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

const receiptFactsInclude = {
  items: true,
  fulfillments: {
    where: { status: { not: 'cancelled' } },
    include: {
      items: {
        include: {
          shipmentItems: {
            include: {
              shipment: { include: { deliveryConfirmation: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.OrderInclude;

export type OrderReceiptFacts = Prisma.OrderGetPayload<{ include: typeof receiptFactsInclude }>;
export type StoredBuyerReceiptConfirmation = Prisma.BuyerReceiptConfirmationGetPayload<object>;

const orderTrackingInclude = {
  buyerReceiptConfirmation: true,
  fulfillments: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      shipments: {
        orderBy: { createdAt: 'asc' as const },
        include: {
          trackingEvents: {
            orderBy: [{ eventTime: 'asc' as const }, { recordedAt: 'asc' as const }],
          },
          deliveryConfirmation: true,
        },
      },
    },
  },
} satisfies Prisma.OrderInclude;

export type OrderTrackingFacts = Prisma.OrderGetPayload<{ include: typeof orderTrackingInclude }>;

/**
 * System-mediated receipt confirmation persistence boundary.
 *
 * @remarks The customer endpoint establishes customer authority; this
 * repository then evaluates tenant operational evidence and writes the
 * immutable confirmation in one system transaction. Customers never gain
 * direct access to tenant fulfillment records or escrow mutation authority.
 */
@Injectable()
export class ReceiptConfirmationRepository {
  constructor(private readonly prismaService: PrismaService) {}

  private get prisma(): PrismaClient {
    return this.prismaService.db;
  }

  async confirmOrderReceipt(input: {
    orderId: string;
    customerId: string;
    note?: string;
  }): Promise<{ confirmation: StoredBuyerReceiptConfirmation; idempotentReplay: boolean }> {
    return this.withSystemTransaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: input.orderId },
        include: receiptFactsInclude,
      });
      if (!order || order.customerId !== input.customerId) throw new Error('ORDER_NOT_FOUND');

      const existing = await tx.buyerReceiptConfirmation.findUnique({
        where: { orderId: input.orderId },
      });
      if (existing) return { confirmation: existing, idempotentReplay: true };

      this.assertOrderFullyReceived(order);
      const confirmation = await tx.buyerReceiptConfirmation.create({
        data: {
          id: ulid(),
          orderId: order.id,
          tenantId: order.tenantId,
          customerId: order.customerId,
          note: input.note,
        },
      });
      return { confirmation, idempotentReplay: false };
    });
  }

  async findByOrderIdSystem(orderId: string): Promise<StoredBuyerReceiptConfirmation | null> {
    return this.withSystemTransaction((tx) =>
      tx.buyerReceiptConfirmation.findUnique({ where: { orderId } }),
    );
  }

  /** Reads order-owned logistics tracking evidence through the controlled system boundary. */
  async findOrderTrackingSystem(orderId: string): Promise<OrderTrackingFacts | null> {
    return this.withSystemTransaction((tx) =>
      tx.order.findUnique({ where: { id: orderId }, include: orderTrackingInclude }),
    );
  }

  /**
   * Requires complete tenant operational evidence before accepting buyer
   * receipt as an escrow-release signal. Carrier quantities count only after
   * shipment delivery confirmation; pickup quantities count only after the
   * pickup fulfillment reaches completed operational handover.
   */
  private assertOrderFullyReceived(order: OrderReceiptFacts): void {
    for (const line of order.items) {
      let fulfilledQuantity = 0;
      let receivedQuantity = 0;

      for (const fulfillment of order.fulfillments) {
        for (const item of fulfillment.items) {
          if (item.orderItemId !== line.id) continue;
          fulfilledQuantity += item.quantity;

          if (fulfillment.fulfillmentMethod === 'in_store_pickup') {
            if (fulfillment.status === 'completed') receivedQuantity += item.quantity;
            continue;
          }

          for (const shipmentItem of item.shipmentItems) {
            if (
              shipmentItem.shipment.status === 'delivered' &&
              shipmentItem.shipment.deliveryConfirmation
            ) {
              receivedQuantity += shipmentItem.quantity;
            }
          }
        }
      }

      if (fulfilledQuantity < line.quantity) {
        throw new Error('ORDER_NOT_FULLY_FULFILLED');
      }
      if (receivedQuantity < line.quantity) {
        throw new Error('ORDER_OPERATIONAL_RECEIPT_INCOMPLETE');
      }
    }
  }

  /** Executes receipt evaluation/write under the explicit system RLS boundary. */
  private async withSystemTransaction<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const context = {
      accountId: 'receipt-confirmation-service',
      scope: 'system',
      identityId: 'receipt-confirmation-service',
    };
    return AuthContextManager.withContext(context, () =>
      AuthContextManager.withRlsTransaction(this.prisma, (tx) =>
        operation(tx as Prisma.TransactionClient),
      ),
    );
  }
}
