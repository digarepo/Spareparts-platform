import { Logger } from '@nestjs/common';

/**
 * Notification channel transport ports and Release 1 implementations.
 *
 * @remarks
 * Transports are narrow network ports injected into channel executors so the
 * durable worker never depends on provider internals. Provider acceptance is
 * the only honest success signal: neither web push nor SMS can confirm
 * device delivery, and neither is ever exactly-once.
 */

export interface PushSendInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  payload: string;
  ttlSeconds: number;
  timeoutMs: number;
}

export interface PushSendResult {
  providerRef: string | null;
}

export class PushTransportError extends Error {
  constructor(
    message: string,
    readonly statusCode: number | null,
  ) {
    super(message);
    this.name = 'PushTransportError';
  }
}

export interface PushTransport {
  send(input: PushSendInput): Promise<PushSendResult>;
}

export interface SmsSendInput {
  phone: string;
  message: string;
  tenantId: string;
  deliveryId: string;
}

export interface SmsSendResult {
  providerRef: string;
  costAmount: string;
  costCurrency: string;
}

export class SmsTransportError extends Error {
  constructor(
    message: string,
    readonly transient: boolean,
  ) {
    super(message);
    this.name = 'SmsTransportError';
  }
}

export interface SmsTransport {
  send(input: SmsSendInput): Promise<SmsSendResult>;
}

export interface WebPushConfig {
  enabled: boolean;
  publicKey: string;
  privateKey: string;
  subject: string;
  ttlSeconds: number;
  timeoutMs: number;
}

export interface SmsConfig {
  enabled: boolean;
  provider: 'fake' | 'disabled';
  tenantDailyLimit: number;
  costPerMessage: string;
  costCurrency: string;
}

function boundedInt(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const parsed = value ? Number.parseInt(value, 10) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < minimum) return fallback;
  return Math.min(maximum, parsed);
}

/** Reads web push deployment configuration. Missing keys disable the channel. */
export function readWebPushConfig(
  env: Record<string, string | undefined> = process.env,
): WebPushConfig {
  const publicKey = env.WEB_PUSH_VAPID_PUBLIC_KEY ?? '';
  const privateKey = env.WEB_PUSH_VAPID_PRIVATE_KEY ?? '';
  const explicitlyDisabled = env.WEB_PUSH_ENABLED === 'false';
  const enabled = !explicitlyDisabled && publicKey.length > 0 && privateKey.length > 0;
  return {
    enabled,
    publicKey,
    privateKey,
    subject: env.WEB_PUSH_VAPID_SUBJECT ?? 'mailto:operations@example.invalid',
    ttlSeconds: boundedInt(env.WEB_PUSH_TTL_SECONDS, 1800, 60, 86_400),
    timeoutMs: boundedInt(env.WEB_PUSH_TIMEOUT_MS, 10_000, 1000, 25_000),
  };
}

/** Reads SMS fallback deployment configuration. Default posture is disabled. */
export function readSmsConfig(env: Record<string, string | undefined> = process.env): SmsConfig {
  const enabled = env.SMS_FALLBACK_ENABLED === 'true';
  const provider = env.SMS_FALLBACK_PROVIDER === 'fake' ? 'fake' : 'disabled';
  return {
    enabled,
    provider: enabled ? provider : 'disabled',
    tenantDailyLimit: boundedInt(env.SMS_TENANT_DAILY_LIMIT, 20, 1, 500),
    costPerMessage: env.SMS_COST_PER_MESSAGE_ETB ?? '0.50',
    costCurrency: 'ETB',
  };
}

/**
 * Production web push transport backed by the `web-push` library.
 *
 * @remarks Constructed lazily through {@link createWebPushTransport}; VAPID
 * details are process configuration and never logged. HTTP 404/410 responses
 * mean the subscription is gone; other 4xx responses are permanent for the
 * subscription; 5xx and network failures are transient.
 */
export class WebPushLibraryTransport implements PushTransport {
  private readonly logger = new Logger(WebPushLibraryTransport.name);

  constructor(private readonly config: WebPushConfig) {}

  async send(input: PushSendInput): Promise<PushSendResult> {
    // Required lazily so test environments without VAPID keys never initialize
    // the library's global state.
    const webpush = await import('web-push');
    webpush.setVapidDetails(this.config.subject, this.config.publicKey, this.config.privateKey);
    try {
      const response = await webpush.sendNotification(
        { endpoint: input.endpoint, keys: { p256dh: input.p256dh, auth: input.auth } },
        input.payload,
        { TTL: input.ttlSeconds, timeout: input.timeoutMs },
      );
      const location =
        response && typeof response === 'object' && 'headers' in response
          ? ((response.headers as Record<string, string | undefined>)?.location ?? null)
          : null;
      return { providerRef: location };
    } catch (error) {
      const statusCode =
        error && typeof error === 'object' && 'statusCode' in error
          ? ((error as { statusCode?: number }).statusCode ?? null)
          : null;
      throw new PushTransportError(
        error instanceof Error ? error.message : 'push send failed',
        statusCode,
      );
    }
  }
}

/**
 * Controlled Release 1 SMS substitute.
 *
 * @remarks Implements the real provider contract (acceptance reference or
 * typed failure) without any network. Every acceptance is recorded into the
 * notification ledger by the executing channel, including configured cost
 * evidence, so cost measurement and cap behavior are exercised exactly as
 * they would be against a live provider.
 */
export class FakeSmsTransport implements SmsTransport {
  constructor(private readonly config: SmsConfig) {}

  async send(input: SmsSendInput): Promise<SmsSendResult> {
    if (this.config.provider !== 'fake') {
      throw new SmsTransportError('sms provider is not configured', false);
    }
    return {
      providerRef: `fake-sms:${input.deliveryId}`,
      costAmount: this.config.costPerMessage,
      costCurrency: this.config.costCurrency,
    };
  }
}

/** Builds the production push transport for the current configuration. */
export function createWebPushTransport(config: WebPushConfig): PushTransport {
  return new WebPushLibraryTransport(config);
}

/** Builds the configured SMS transport, or null when SMS is disabled. */
export function createSmsTransport(config: SmsConfig): SmsTransport | null {
  if (!config.enabled || config.provider !== 'fake') return null;
  return new FakeSmsTransport(config);
}
