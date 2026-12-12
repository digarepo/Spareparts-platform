import { Inject, Injectable, Logger } from '@nestjs/common';

import { generateULID } from '@spareparts/contracts';

import { PrismaService } from '../prisma/prisma.service';
import { MAIL_PROVIDER, type MailMessage, type MailProvider } from './mail.provider';

export type MailTemplate =
  | 'staff_invite'
  | 'tenant_lifecycle'
  | 'order_confirmation'
  | 'password_reset'
  | 'email_verification';

export interface SendMailResult {
  status: 'queued' | 'failed';
  eventId: string;
}

/**
 * Provider-agnostic outbound mail boundary.
 *
 * @remarks
 * Every send attempt lands in `notification_events` — the append-only
 * delivery ledger — with its correlation reference. Send failures never
 * propagate to callers; the caller decides delivery fallback semantics from
 * the returned status, so a mail outage cannot break a committed invite.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(MAIL_PROVIDER) private readonly provider: MailProvider,
  ) {}

  async send(params: {
    template: MailTemplate;
    message: MailMessage;
    correlationId?: string;
  }): Promise<SendMailResult> {
    const eventId = generateULID();
    try {
      const result = await this.provider.send(params.message);
      await this.record({
        id: eventId,
        template: params.template,
        recipient: params.message.to,
        status: 'queued',
        providerMessageId: result.providerMessageId,
        correlationId: params.correlationId,
      });
      return { status: 'queued', eventId };
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 250) : 'send failed';
      this.logger.error(`Mail send failed template=${params.template} reason=${reason}`);
      await this.record({
        id: eventId,
        template: params.template,
        recipient: params.message.to,
        status: 'failed',
        failureReason: reason,
        correlationId: params.correlationId,
      });
      return { status: 'failed', eventId };
    }
  }

  private async record(params: {
    id: string;
    template: MailTemplate;
    recipient: string;
    status: 'queued' | 'failed';
    providerMessageId?: string | null;
    failureReason?: string;
    correlationId?: string;
  }): Promise<void> {
    try {
      await this.prisma.db.notificationEvent.create({
        data: {
          id: params.id,
          channel: 'email',
          template: params.template,
          recipient: params.recipient,
          status: params.status,
          providerMessageId: params.providerMessageId ?? null,
          failureReason: params.failureReason ?? null,
          correlationId: params.correlationId ?? null,
        },
      });
    } catch (error) {
      // Delivery audit must never break a send or its caller.
      this.logger.error(`Failed to record notification event template=${params.template}`, error);
    }
  }
}
