import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ulid } from 'ulid';

const STAGE_COPY = {
  initial: {
    title: 'New order needs confirmation',
    body: 'A new order is waiting for merchant action.',
  },
  reminder: {
    title: 'Order still needs confirmation',
    body: 'An order is still waiting for merchant action.',
  },
  escalation: {
    title: 'Order confirmation is overdue',
    body: 'An order needs attention from authorized merchant staff.',
  },
} as const;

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
    const copy = STAGE_COPY[input.reminderStage];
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
