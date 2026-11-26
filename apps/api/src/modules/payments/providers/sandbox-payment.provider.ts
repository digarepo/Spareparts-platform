import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  PaymentProviderCapabilities,
  PaymentProviderInitiationInput,
  PaymentProviderInitiationResult,
  PaymentProviderPort,
  PaymentProviderSessionInitiationInput,
  PaymentProviderSessionInitiationResult,
} from '@spareparts/domains/payments';

/**
 * Deterministic non-production payment provider used to exercise the real
 * provider port, persistence, webhook, and recovery boundaries.
 *
 * @remarks
 * - This is not a settlement provider and must never be enabled implicitly
 *   in production.
 * - It returns opaque references and an instructions-only client action.
 * - webhook signatures are HMACs over a canonical JSON representation; real
 *   provider adapters must implement their native verification scheme.
 */
@Injectable()
export class SandboxPaymentProvider implements PaymentProviderPort {
  readonly name = 'sandbox';
  readonly capabilities: PaymentProviderCapabilities = {
    hostedCheckout: false,
    paymentSessions: true,
    directPaymentIntents: true,
    serverSideVerification: false,
    webhookSignatureScheme: 'canonical-json-hmac' as const,
    methods: ['mobile_money', 'card', 'bank_transfer'],
    currencies: ['ETB'],
  };

  assertAvailable(): void {
    if (process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException(
        'Sandbox payment provider cannot be used in production',
      );
    }
  }

  async createPaymentIntent(
    input: PaymentProviderInitiationInput,
  ): Promise<PaymentProviderInitiationResult> {
    this.assertAvailable();
    if (process.env.PAYMENT_SANDBOX_FORCE_INITIATION_FAILURE === 'true') {
      throw new Error('Sandbox provider rejected initiation');
    }

    const reference = `sbx_${randomUUID()}`;
    return {
      providerIntentId: reference,
      clientAction: {
        type: 'instructions',
        token: reference,
        instructions:
          'Sandbox payment initiated. Use the signed sandbox webhook to record success or failure.',
      },
      providerPayload: {
        sandbox: true,
        method: input.method,
        reference,
      },
    };
  }

  async createPaymentSession(
    input: PaymentProviderSessionInitiationInput,
  ): Promise<PaymentProviderSessionInitiationResult> {
    this.assertAvailable();
    if (process.env.PAYMENT_SANDBOX_FORCE_INITIATION_FAILURE === 'true') {
      throw new Error('Sandbox provider rejected session initiation');
    }

    const reference = `sbx_session_${randomUUID()}`;
    return {
      providerSessionReference: reference,
      clientAction: {
        type: 'instructions',
        token: reference,
        instructions:
          'Sandbox payment session initiated. Use the signed sandbox webhook to record the final outcome once.',
      },
      providerPayload: {
        sandbox: true,
        session: true,
        method: input.method,
        orderIds: input.orderIds,
        reference,
      },
    };
  }

  /** Returns the configured webhook secret, failing closed when absent. */
  webhookSecret(): string {
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!secret) {
      throw new ServiceUnavailableException('Payment webhook verification is not configured');
    }
    return secret;
  }

  /** Verifies the sandbox HMAC signature in constant time. */
  verifyWebhookSignature(payload: unknown, signature: string | undefined): boolean {
    if (!signature) return false;
    const expected = this.signWebhookPayload(payload, this.webhookSecret());
    const expectedBuffer = Buffer.from(expected, 'hex');
    const actualBuffer = Buffer.from(signature, 'hex');
    return (
      expectedBuffer.length === actualBuffer.length && timingSafeEqual(expectedBuffer, actualBuffer)
    );
  }

  /** Sandbox webhooks already use the provider-agnostic envelope. */
  normalizeWebhook(payload: unknown): unknown {
    return payload;
  }

  /** Signs a payload for sandbox webhook tests and local development. */
  signWebhookPayload(payload: unknown, secret: string): string {
    return createHmac('sha256', secret).update(canonicalJson(payload)).digest('hex');
  }
}

/** Produces a stable JSON representation with recursively sorted object keys. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
