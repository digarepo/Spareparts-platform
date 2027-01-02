import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type {
  PaymentProviderCapabilities,
  PaymentProviderInitiationInput,
  PaymentProviderInitiationResult,
  PaymentProviderPort,
  PaymentProviderSessionInitiationInput,
  PaymentProviderSessionInitiationResult,
  PaymentProviderVerificationResult,
} from '@spareparts/domains/payments';
import { canonicalJson } from './sandbox-payment.provider';

const CHAPA_DEFAULT_BASE_URL = 'https://api.chapa.global/v2';
const CHAPA_REFERENCE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Chapa v2 hosted-checkout adapter.
 *
 * @remarks
 * - Uses the private API key only server-side; the public key is never needed
 *   for hosted checkout initiation or verification.
 * - Uses integer minor units exactly as Chapa documents (cents for ETB/USD).
 * - Webhook authenticity uses the configured webhook secret and exact raw HTTP
 *   bytes, never reparsed/reserialized JSON.
 * - Successful webhooks are only a trigger. `verifyPayment` is the server-side
 *   confirmation path required before financial success is applied.
 */
@Injectable()
export class ChapaPaymentProvider implements PaymentProviderPort {
  readonly name = 'chapa';
  readonly capabilities: PaymentProviderCapabilities = {
    hostedCheckout: true,
    paymentSessions: true,
    directPaymentIntents: true,
    serverSideVerification: true,
    webhookSignatureScheme: 'raw-body-hmac',
    methods: ['mobile_money', 'card', 'bank_transfer'],
    currencies: ['ETB'],
  };

  /**
   * Validates the complete server-side configuration required for real hosted
   * checkout operation. This intentionally exposes no secret material.
   */
  assertConfiguration(): void {
    this.privateKey();
    this.webhookSecret();
    this.validateHttpsUrl(
      chapaBaseUrl(),
      'CHAPA_API_BASE_URL/CHAPA_BASE_URL',
    );
    if (process.env.CHAPA_CALLBACK_URL) {
      this.validateHttpsUrl(process.env.CHAPA_CALLBACK_URL, 'CHAPA_CALLBACK_URL');
    }
  }

  /** Initiates one direct payment intent through Chapa hosted checkout. */
  async createPaymentIntent(
    input: PaymentProviderInitiationInput,
  ): Promise<PaymentProviderInitiationResult> {
    const result = await this.createHostedCheckout({
      amountMinor: input.amount.amountMinor,
      currency: input.amount.currency,
      method: input.method,
      returnUrl: input.returnUrl,
      idempotencyKey: `pi-${input.paymentId}-${input.paymentAttemptId}`,
      meta: {
        integration: 'spareparts',
        payment_id: input.paymentId,
        payment_attempt_id: input.paymentAttemptId,
        order_id: input.orderId,
      },
    });
    return {
      providerIntentId: result.chapaReference,
      providerPaymentId: result.chapaReference,
      clientAction: { type: 'redirect', url: result.checkoutUrl },
      providerPayload: {
        provider: 'chapa',
        flow: 'hosted_checkout',
        merchantReference: result.merchantReference,
        chapaReference: result.chapaReference,
        checkoutCreatedAt: result.createdAt,
        checkoutExpiresAt: result.expiresAt,
        environment: this.environment(),
      },
    };
  }

  /** Initiates one multi-order payment session as one customer-facing checkout. */
  async createPaymentSession(
    input: PaymentProviderSessionInitiationInput,
  ): Promise<PaymentProviderSessionInitiationResult> {
    const result = await this.createHostedCheckout({
      amountMinor: input.totalAmount.amountMinor,
      currency: input.totalAmount.currency,
      method: input.method,
      returnUrl: input.returnUrl,
      idempotencyKey: `ps-${input.paymentSessionId}`,
      meta: {
        integration: 'spareparts',
        payment_session_id: input.paymentSessionId,
        order_ids: input.orderIds,
      },
    });
    return {
      providerSessionReference: result.chapaReference,
      clientAction: { type: 'redirect', url: result.checkoutUrl },
      providerPayload: {
        provider: 'chapa',
        flow: 'hosted_checkout',
        session: true,
        merchantReference: result.merchantReference,
        chapaReference: result.chapaReference,
        checkoutCreatedAt: result.createdAt,
        checkoutExpiresAt: result.expiresAt,
        environment: this.environment(),
      },
    };
  }

  /** Verifies Chapa's exact-wire-body webhook HMAC in constant time. */
  verifyWebhookSignature(
    _payload: unknown,
    signature: string | undefined,
    rawBody?: Uint8Array,
  ): boolean {
    if (!signature || !rawBody || rawBody.length === 0) return false;
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const expected = createHmac('sha256', this.webhookSecret()).update(rawBody).digest('hex');
    const expectedBuffer = Buffer.from(expected, 'hex');
    const actualBuffer = Buffer.from(signature, 'hex');
    return (
      expectedBuffer.length === actualBuffer.length && timingSafeEqual(expectedBuffer, actualBuffer)
    );
  }

  /** Translates the authenticated Chapa payment webhook into the platform envelope. */
  normalizeWebhook(payload: unknown, rawBody?: Uint8Array): unknown {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Invalid Chapa webhook payload');
    }
    const event = payload as Record<string, unknown>;
    if (event.webhook_type !== 'payment' || typeof event.event !== 'string') {
      throw new Error('Unsupported Chapa webhook type');
    }

    const meta =
      event.meta && typeof event.meta === 'object' && !Array.isArray(event.meta)
        ? (event.meta as Record<string, unknown>)
        : {};
    const status = stringField(event.status);
    const mode = stringField(event.mode);
    if (mode && mode !== this.environment()) {
      throw new Error('Chapa webhook environment does not match provider configuration');
    }
    const expectedStatuses: Record<string, string> = {
      'payment.success': 'success',
      'payment.failed': 'failed',
      'payment.cancelled': 'cancelled',
      'payment.incomplete': 'incomplete',
      'payment.auth_needed': 'auth_needed',
      'payment.blocked': 'blocked',
    };
    const expectedStatus = expectedStatuses[event.event];
    if (expectedStatus && status !== expectedStatus) {
      throw new Error('Chapa webhook event and status are inconsistent');
    }
    const canonicalEvent = canonicalEventType(event.event);
    const digestSource = rawBody ?? Buffer.from(canonicalJson(payload), 'utf8');
    const occurredAt = stringField(event.updated_at) ?? stringField(event.created_at);

    return {
      provider: this.name,
      providerEventId: `chapa_${createHash('sha256').update(digestSource).digest('hex')}`,
      eventType: canonicalEvent,
      occurredAt:
        occurredAt && !Number.isNaN(Date.parse(occurredAt))
          ? new Date(occurredAt).toISOString()
          : new Date().toISOString(),
      paymentId: ulidField(meta.payment_id),
      paymentAttemptId: ulidField(meta.payment_attempt_id),
      paymentSessionId: ulidField(meta.payment_session_id),
      providerReference:
        stringField(event.chapa_reference) ?? stringField(event.merchant_reference),
      payload: event,
    };
  }

  /** Confirms payment state using Chapa's verification API. */
  async verifyPayment(reference: string): Promise<PaymentProviderVerificationResult> {
    const response = await this.chapaRequest<{ data?: Record<string, unknown> }>(
      `/payments/${encodeURIComponent(reference)}/verify`,
      { method: 'GET' },
    );
    const data = response.data;
    if (!data) throw new Error('Chapa verification response did not include payment data');

    const rawStatus = stringField(data.status)?.toUpperCase();
    const amountMinor = numberField(data.amount);
    const currency = stringField(data.currency);
    if (!rawStatus || amountMinor === undefined || !currency) {
      throw new Error('Chapa verification response omitted required payment truth');
    }

    return {
      status:
        rawStatus === 'SUCCESS'
          ? 'success'
          : ['FAILED', 'CANCELLED', 'BLOCKED'].includes(rawStatus)
            ? 'failed'
            : 'pending',
      amount: { amountMinor, currency },
      currency,
      providerReference: stringField(data.chapa_reference),
      merchantReference: stringField(data.merchant_reference),
      rawPayload: data,
    };
  }

  /** Creates one Chapa hosted checkout and extracts its provider reference from the returned URL. */
  private async createHostedCheckout(input: {
    amountMinor: number;
    currency: string;
    method: string;
    returnUrl?: string;
    idempotencyKey: string;
    meta: Record<string, unknown>;
  }): Promise<{
    checkoutUrl: string;
    merchantReference: string;
    chapaReference: string;
    createdAt?: string;
    expiresAt?: string;
  }> {
    this.assertConfiguration();
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 100) {
      throw new Error('Chapa hosted checkout amount must be an integer of at least 100 cents');
    }
    if (!this.capabilities.currencies.includes(input.currency)) {
      throw new Error(`Chapa adapter is not configured for currency: ${input.currency}`);
    }

    const merchantReference = randomMerchantReference();
    const body: Record<string, unknown> = {
      amount: input.amountMinor,
      currency: input.currency,
      merchant_reference: merchantReference,
      meta: input.meta,
    };
    const preferredMethods = preferredPaymentMethods(input.method);
    if (preferredMethods) body.preferred_payment_methods = preferredMethods;
    const callbackUrl = process.env.CHAPA_CALLBACK_URL;
    if (callbackUrl) body.callback_url = callbackUrl;
    if (input.returnUrl) body.return_url = input.returnUrl;

    const response = await this.chapaRequest<{ data?: Record<string, unknown> }>(
      '/payments/hosted',
      {
        method: 'POST',
        idempotencyKey: sha256Hex(input.idempotencyKey),
        body,
      },
    );
    const checkoutUrl = stringField(response.data?.checkout_url);
    if (!checkoutUrl)
      throw new Error('Chapa hosted checkout response did not include checkout_url');
    const chapaReference = checkoutUrl.split('/').filter(Boolean).at(-1);
    if (!chapaReference) throw new Error('Chapa checkout URL did not include a payment reference');

    return {
      checkoutUrl,
      merchantReference,
      chapaReference,
      createdAt: stringField(response.data?.created_at),
      expiresAt: stringField(response.data?.expires_at),
    };
  }

  /** Performs a bounded Chapa API request and rejects non-success API envelopes. */
  private async chapaRequest<T extends object>(
    path: string,
    input: {
      method: 'GET' | 'POST';
      idempotencyKey?: string;
      body?: Record<string, unknown>;
    },
  ): Promise<T & { status?: unknown; message?: unknown }> {
    const baseUrl = chapaBaseUrl().replace(/\/$/, '');
    const response = await fetch(`${baseUrl}${path}`, {
      method: input.method,
      headers: {
        Authorization: `Bearer ${this.privateKey()}`,
        'Content-Type': 'application/json',
        ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
      },
      body: input.body ? JSON.stringify(input.body) : undefined,
      signal: AbortSignal.timeout(Number(process.env.CHAPA_HTTP_TIMEOUT_MS ?? 10000)),
    });
    const text = await response.text();
    let parsed: T & { status?: unknown; message?: unknown };
    try {
      parsed = JSON.parse(text) as T & { status?: unknown; message?: unknown };
    } catch {
      throw new Error(`Chapa API returned a non-JSON response with HTTP ${response.status}`);
    }
    if (!response.ok || parsed.status !== 'success') {
      const message =
        typeof parsed.message === 'string' ? parsed.message : 'Chapa API request failed';
      throw new Error(`${message} (HTTP ${response.status})`);
    }
    return parsed;
  }

  /** Returns the server-side private key after environment-mode validation. */
  private privateKey(): string {
    const key = process.env.CHAPA_PRIVATE_KEY ?? process.env.CHAPA_SECRET_KEY;
    if (!key) {
      throw new ServiceUnavailableException('Chapa payment provider is not configured');
    }
    const environment = this.environment();
    if (environment === 'test' && !key.startsWith('CHAPA_TEST_')) {
      throw new ServiceUnavailableException('Chapa test mode requires a CHAPA_TEST_ private key');
    }
    if (environment === 'live' && !key.startsWith('CHAPA_LIVE_')) {
      throw new ServiceUnavailableException('Chapa live mode requires a CHAPA_LIVE_ private key');
    }
    return key;
  }

  /** Returns the webhook secret, failing closed when webhook verification is unconfigured. */
  private webhookSecret(): string {
    const secret = process.env.CHAPA_WEBHOOK_SECRET;
    if (!secret) {
      throw new ServiceUnavailableException('Chapa webhook verification is not configured');
    }
    return secret;
  }

  /** Resolves the explicit Chapa environment. Defaults outside production to test. */
  private environment(): 'test' | 'live' {
    const configured = process.env.CHAPA_ENVIRONMENT ?? process.env.CHAPA_ENV;
    if (configured === 'live' || configured === 'test') return configured;
    if (configured) {
      throw new ServiceUnavailableException('CHAPA_ENVIRONMENT/CHAPA_ENV must be either test or live');
    }
    return process.env.NODE_ENV === 'production' ? 'live' : 'test';
  }

  /** Validates HTTPS-only provider/control-plane URLs. */
  private validateHttpsUrl(value: string, name: string): void {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new ServiceUnavailableException(`${name} must be a valid URL`);
    }
    if (parsed.protocol !== 'https:') {
      throw new ServiceUnavailableException(`${name} must use HTTPS`);
    }
  }
}

/** Maps customer-facing payment families to enabled Chapa checkout slugs where a stable slug is documented. */
function preferredPaymentMethods(method: string): string[] | undefined {
  if (method === 'mobile_money') return ['telebirr'];
  return undefined;
}

/** Maps Chapa-native event names onto the provider-agnostic event vocabulary. */
function canonicalEventType(event: string): string {
  switch (event) {
    case 'payment.success':
      return 'payment.succeeded';
    case 'payment.failed':
    case 'payment.blocked':
      return 'payment.failed';
    case 'payment.incomplete':
      return 'payment.timeout';
    case 'payment.auth_needed':
      return 'payment.processing';
    default:
      return event;
  }
}

/** Generates a 20-character lowercase merchant reference with ~103 bits of entropy. */
function randomMerchantReference(): string {
  let output = '';
  while (output.length < 20) {
    for (const byte of randomBytes(32)) {
      // 252 is evenly divisible by 36, preventing modulo bias.
      if (byte >= 252) continue;
      output += CHAPA_REFERENCE_ALPHABET[byte % CHAPA_REFERENCE_ALPHABET.length];
      if (output.length === 20) break;
    }
  }
  return output;
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function numberField(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

function ulidField(value: unknown): string | undefined {
  return typeof value === 'string' && ULID_PATTERN.test(value) ? value : undefined;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Resolves the Chapa API base URL; CHAPA_API_BASE_URL takes precedence over the brief-name alias CHAPA_BASE_URL. */
function chapaBaseUrl(): string {
  return (
    process.env.CHAPA_API_BASE_URL ?? process.env.CHAPA_BASE_URL ?? CHAPA_DEFAULT_BASE_URL
  );
}
