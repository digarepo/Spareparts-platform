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

/** Explicit provider capability declaration used for configuration validation. */
export interface PaymentProviderCapabilities {
  hostedCheckout: boolean;
  paymentSessions: boolean;
  directPaymentIntents: boolean;
  serverSideVerification: boolean;
  webhookSignatureScheme: 'canonical-json-hmac' | 'raw-body-hmac' | 'payload-rsa-pss' | 'none';
  methods: PaymentMethod[];
  currencies: string[];
}

/** Provider verification result for server-side payment confirmation. */
export interface PaymentProviderVerificationResult {
  status: 'success' | 'failed' | 'pending';
  amount: MoneyMinor;
  currency: string;
  providerReference?: string;
  merchantReference?: string;
  rawPayload?: Record<string, unknown>;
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
  readonly capabilities: PaymentProviderCapabilities;
  createPaymentIntent(
    input: PaymentProviderInitiationInput,
  ): Promise<PaymentProviderInitiationResult>;

  createPaymentSession(
    input: PaymentProviderSessionInitiationInput,
  ): Promise<PaymentProviderSessionInitiationResult>;

  /**
   * Verifies transport authenticity for a provider webhook payload.
   *
   * @remarks Providers that authenticate exact wire bytes receive the raw
   * body. Providers must return false rather than trusting reparsed JSON when
   * their native scheme requires raw bytes and those bytes are unavailable.
   */
  verifyWebhookSignature(
    payload: unknown,
    signature: string | undefined,
    rawBody?: Uint8Array,
  ): boolean;

  /** Translates a provider-native webhook into the provider-agnostic envelope shape. */
  normalizeWebhook(payload: unknown, rawBody?: Uint8Array): unknown;

  /**
   * Confirms a definitive payment result server-side before financial success
   * is applied. Providers without a verification API may omit this only when
   * their webhook transport itself is the authoritative final-result channel.
   */
  verifyPayment?(reference: string): Promise<PaymentProviderVerificationResult>;
}
