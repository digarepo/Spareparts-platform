import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type {
  PaymentProviderCapabilities,
  PaymentProviderInitiationInput,
  PaymentProviderInitiationResult,
  PaymentProviderPort,
  PaymentProviderSessionInitiationInput,
  PaymentProviderSessionInitiationResult,
  PaymentProviderVerificationResult,
} from '@spareparts/domains/payments';

/**
 * Explicit no-op provider for deployments that run without online payments.
 *
 * @remarks
 * - Selected only by `PAYMENT_PROVIDER_DRIVER=disabled`; it is never implicit.
 * - Every operation fails closed with 503. It never fabricates references,
 *   client actions, or successful outcomes, and never mutates financial state.
 * - Webhook signatures always verify false so provider callbacks for a
 *   disabled deployment are rejected before any payload is trusted.
 */
@Injectable()
export class DisabledPaymentProvider implements PaymentProviderPort {
  readonly name = 'disabled';
  readonly capabilities: PaymentProviderCapabilities = {
    hostedCheckout: false,
    paymentSessions: false,
    directPaymentIntents: false,
    serverSideVerification: false,
    webhookSignatureScheme: 'none',
    methods: [],
    currencies: [],
  };

  private unavailable(): never {
    throw new ServiceUnavailableException('Payments are disabled on this deployment');
  }

  async createPaymentIntent(
    _input: PaymentProviderInitiationInput,
  ): Promise<PaymentProviderInitiationResult> {
    this.unavailable();
  }

  async createPaymentSession(
    _input: PaymentProviderSessionInitiationInput,
  ): Promise<PaymentProviderSessionInitiationResult> {
    this.unavailable();
  }

  verifyWebhookSignature(
    _payload: unknown,
    _signature: string | undefined,
    _rawBody?: Uint8Array,
  ): boolean {
    return false;
  }

  normalizeWebhook(payload: unknown): unknown {
    return payload;
  }

  async verifyPayment(_reference: string): Promise<PaymentProviderVerificationResult> {
    this.unavailable();
  }
}
