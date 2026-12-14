import { Injectable, ServiceUnavailableException } from '@nestjs/common';

import type { MailMessage, MailProvider, MailSendResult } from './mail.provider';

/**
 * Resend delivery provider via the public HTTP API (no SDK dependency).
 *
 * @remarks
 * Requires `RESEND_API_KEY` and `MAIL_FROM` (a verified sender in Resend;
 * `onboarding@resend.dev` works for development while the domain is unverified).
 */
@Injectable()
export class ResendMailProvider implements MailProvider {
  private readonly apiKey = process.env.RESEND_API_KEY;
  private readonly from = process.env.MAIL_FROM ?? 'onboarding@resend.dev';

  async send(message: MailMessage): Promise<MailSendResult> {
    if (!this.apiKey) {
      throw new ServiceUnavailableException('RESEND_API_KEY is not configured');
    }
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html !== undefined ? { html: message.html } : {}),
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
    };
    if (!response.ok) {
      throw new ServiceUnavailableException(
        `Resend rejected the message (${response.status}${payload.message ? `: ${payload.message}` : ''})`,
      );
    }
    return { providerMessageId: payload.id ?? null };
  }
}
