import { Injectable, Logger } from '@nestjs/common';

import type { MailMessage, MailProvider, MailSendResult } from './mail.provider';

/**
 * Local-development provider: records the send without contacting a vendor.
 *
 * @remarks
 * Active when `MAIL_PROVIDER` is unset or `log`. The recipient, subject, and
 * a delivery stub id are logged so flows can be exercised without secrets.
 */
@Injectable()
export class LogMailProvider implements MailProvider {
  private readonly logger = new Logger(LogMailProvider.name);

  async send(message: MailMessage): Promise<MailSendResult> {
    const providerMessageId = `log-${Date.now()}`;
    this.logger.log(
      `Mail queued (log provider) to=${message.to} subject="${message.subject}" id=${providerMessageId}`,
    );
    return { providerMessageId };
  }
}
