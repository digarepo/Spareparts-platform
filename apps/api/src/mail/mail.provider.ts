/**
 * Outbound mail provider contract.
 *
 * @remarks
 * Providers are transport-only: they accept a fully composed message and
 * return the provider's delivery reference. Provider selection happens once
 * in `MailModule` via `MAIL_PROVIDER`; call sites never branch on vendors.
 */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailSendResult {
  providerMessageId: string | null;
}

export interface MailProvider {
  send(message: MailMessage): Promise<MailSendResult>;
}

export const MAIL_PROVIDER = Symbol('MAIL_PROVIDER');
