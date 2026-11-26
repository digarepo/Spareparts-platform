import type {
  MoneyMinor,
  PaymentClientAction,
  PaymentMethod,
} from '@spareparts/contracts/payments';

/** Dependency-injection token for the provider-agnostic payment port. */
export const PAYMENT_PROVIDER_PORT = Symbol('PAYMENT_PROVIDER_PORT');

/**
 * Provider-facing payment initiation input.
 *
 * @remarks The port is deliberately provider-agnostic. Internal identifiers
 * remain authoritative; provider references returned here are opaque audit
 * artifacts only.
 */
export interface PaymentProviderInitiationInput {
  paymentId: string;
  paymentAttemptId: string;
  orderId: string;
  tenantId: string;
  customerId: string;
  amount: MoneyMinor;
  method: PaymentMethod;
  returnUrl?: string;
  cancelUrl?: string;
}

/** Provider-facing initiation result. */
export interface PaymentProviderInitiationResult {
  providerIntentId?: string;
  providerPaymentId?: string;
  clientAction: PaymentClientAction;
  providerPayload?: Record<string, unknown>;
}

/** Provider-facing payment-session initiation input. */
export interface PaymentProviderSessionInitiationInput {
  paymentSessionId: string;
  customerId: string;
  orderIds: string[];
  totalAmount: MoneyMinor;
  method: PaymentMethod;
  returnUrl?: string;
  cancelUrl?: string;
}

/** Provider-facing payment-session initiation result. */
export interface PaymentProviderSessionInitiationResult {
  providerSessionReference?: string;
  clientAction: PaymentClientAction;
  providerPayload?: Record<string, unknown>;
}

/**
 * Payment provider port.
 *
 * @remarks Implementations own network IO and provider-specific translation.
 * They must not make order, inventory, fulfillment, or payment-meaning
 * decisions. A throw before returning means initiation did not produce a
 * usable provider reference in this MVP port.
 */
export interface PaymentProviderPort {
  readonly name: string;
  createPaymentIntent(
    input: PaymentProviderInitiationInput,
  ): Promise<PaymentProviderInitiationResult>;

  createPaymentSession(
    input: PaymentProviderSessionInitiationInput,
  ): Promise<PaymentProviderSessionInitiationResult>;

  /** Verifies transport authenticity for a provider webhook payload. */
  verifyWebhookSignature(payload: unknown, signature: string | undefined): boolean;
}
