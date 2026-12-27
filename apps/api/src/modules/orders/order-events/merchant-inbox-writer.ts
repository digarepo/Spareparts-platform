import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ulid } from 'ulid';

/**
 * Composes the alert copy for one order. Merchants act on orders they can
 * recognize, so every stage identifies the human order reference and the
 * first product, then states the exact next action. Unknown line detail
 * degrades to the reference alone rather than inventing content.
 */
function composeCopy(
  stage: 'initial' | 'reminder' | 'escalation',
  orderRef: string,
  firstLine: { productName: string; variantName: string; quantity: number } | null,
  extraLineCount: number,
): { title: string; body: string } {
  const product = firstLine
    ? `${firstLine.quantity} x ${firstLine.productName} ${firstLine.variantName}${
        extraLineCount > 0 ? ` and ${extraLineCount} more` : ''
      }`
    : null;
  // The body identifies the ordered products only. Action guidance is the
  // client surface's single responsibility: duplicating instructions in the
  // stored copy once and in the presentation again produced conflicting
  // verbs, and stored copy can never be corrected for changed workflow
  // language after it is written.
  const items = product ? `${product}` : 'Order items are not recorded.';
  if (stage === 'initial') {
    return {
      title: `New order ${orderRef} needs confirmation`,
      body: items,
    };
  }
  if (stage === 'reminder') {
    return {
      title: `Order ${orderRef} still needs confirmation`,
      body: items,
    };
  }
  return {
    title: `Order ${orderRef} confirmation is overdue`,
    body: items,
  };
}

/**
 * Writes the durable merchant-inbox effect for one claimed delivery.
 *
 * The insert is keyed by delivery id and uses ON CONFLICT DO NOTHING so an
 * uncertain retry can be repeated without creating a second visible entry.
 * No buyer name, phone, address, or secret is part of the stored content.
 */
@Injectable()
export class MerchantInboxWriter {
  async write(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      recipientAccountId: string;
      orderId: string;
      eventId: string;
      deliveryId: string;
      reminderStage: 'initial' | 'reminder' | 'escalation';
    },
  ): Promise<void> {
    // The human order reference is the public suffix of the order ULID, the
    // same reference rendered on order surfaces.
    const orderRef = input.orderId.slice(-6).toUpperCase();
    const lines = await tx.orderItem.findMany({
      where: { orderId: input.orderId },
      select: { productName: true, variantName: true, quantity: true },
      orderBy: { id: 'asc' },
    });
    const copy = composeCopy(
      input.reminderStage,
      orderRef,
      lines[0] ?? null,
      Math.max(0, lines.length - 1),
    );
    await tx.$executeRaw`
      INSERT INTO merchant_notification_entries (
        id,
        tenant_id,
        recipient_account_id,
        order_id,
        event_id,
        delivery_id,
        kind,
        title,
        body,
        reminder_stage,
        schema_version,
        created_at
      ) VALUES (
        ${ulid()},
        ${input.tenantId},
        ${input.recipientAccountId},
        ${input.orderId},
        ${input.eventId},
        ${input.deliveryId},
        'order_action_required',
        ${copy.title},
        ${copy.body},
        ${input.reminderStage},
        1,
        NOW()
      )
      ON CONFLICT ("delivery_id") DO NOTHING
    `;
  }
}
