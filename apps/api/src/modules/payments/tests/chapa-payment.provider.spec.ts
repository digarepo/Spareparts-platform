import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ulid } from 'ulid';
import { ChapaPaymentProvider } from '../providers/chapa-payment.provider';

const PRIVATE_KEY = 'CHAPA_TEST_PRIV_unit_test_key';
const WEBHOOK_SECRET = 'unit-chapa-webhook-secret';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ChapaPaymentProvider', () => {
  const originalEnvironment = { ...process.env };
  let provider: ChapaPaymentProvider;

  beforeEach(() => {
    process.env.CHAPA_PRIVATE_KEY = PRIVATE_KEY;
    process.env.CHAPA_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.CHAPA_ENVIRONMENT = 'test';
    provider = new ChapaPaymentProvider();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...originalEnvironment };
  });

  it('creates hosted checkout with integer minor units, bounded merchant reference, and redirect action', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        status: 'success',
        message: 'Payment initiated successfully',
        data: {
          checkout_url: 'https://checkout.chapa.global/CHUNITREF',
          created_at: '2026-10-05T09:30:00Z',
          expires_at: '2026-10-06T09:30:00Z',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await provider.createPaymentSession({
      paymentSessionId: ulid(),
      customerId: ulid(),
      orderIds: [ulid(), ulid()],
      totalAmount: { amountMinor: 40000, currency: 'ETB' },
      method: 'mobile_money',
      returnUrl: 'https://storefront.example/payment/return',
    });

    expect(result.clientAction).toEqual({
      type: 'redirect',
      url: 'https://checkout.chapa.global/CHUNITREF',
    });
    expect(result.providerSessionReference).toBe('CHUNITREF');
    const request = fetchMock.mock.calls.at(0);
    if (!request) throw new Error('Expected hosted checkout fetch call');
    expect(request[0]).toBe('https://api.chapa.global/v2/payments/hosted');
    expect(request[1].headers.Authorization).toBe(`Bearer ${PRIVATE_KEY}`);
    expect(request[1].headers['Idempotency-Key']).toMatch(/^[a-f0-9]{64}$/);
    const body = JSON.parse(request[1].body as string) as Record<string, unknown>;
    expect(body.amount).toBe(40000);
    expect(body.currency).toBe('ETB');
    expect(body.merchant_reference).toMatch(/^[a-z0-9]{20}$/);
    expect(body.preferred_payment_methods).toEqual(['telebirr']);
    expect((body.meta as Record<string, unknown>).payment_session_id).toMatch(/^[0-9A-Z]{26}$/);
    expect(result.providerPayload?.merchantReference).toBe(body.merchant_reference);
  });

  it('verifies webhook signatures over exact raw bytes and rejects reserialized equivalence', () => {
    const raw = '{ "event" : "payment.success", "spacing" : "exact" }';
    const signature = createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
    const payload = JSON.parse(raw) as unknown;

    expect(provider.verifyWebhookSignature(payload, signature, Buffer.from(raw))).toBe(true);
    expect(provider.verifyWebhookSignature(payload, signature)).toBe(false);

    const reserialized = JSON.stringify(payload);
    expect(reserialized).not.toBe(raw);
    expect(provider.verifyWebhookSignature(payload, signature, Buffer.from(reserialized))).toBe(
      false,
    );
  });

  it('normalizes native payment webhooks with internal metadata and deterministic event identity', () => {
    const paymentSessionId = ulid();
    const native = {
      webhook_type: 'payment',
      event: 'payment.success',
      status: 'success',
      mode: 'test',
      currency: 'ETB',
      amount: '40000',
      merchant_reference: 'abcdefghij1234567890',
      chapa_reference: 'CHUNITREF',
      meta: { payment_session_id: paymentSessionId },
      created_at: '2026-10-05T09:30:00Z',
      updated_at: '2026-10-05T09:31:00Z',
    };
    const raw = Buffer.from(JSON.stringify(native));

    const normalized = provider.normalizeWebhook(native, raw) as Record<string, unknown>;
    expect(normalized.provider).toBe('chapa');
    expect(normalized.eventType).toBe('payment.succeeded');
    expect(normalized.paymentSessionId).toBe(paymentSessionId);
    expect(normalized.providerReference).toBe('CHUNITREF');
    expect(normalized.providerEventId).toMatch(/^chapa_[a-f0-9]{64}$/);
    expect(normalized.occurredAt).toBe('2026-10-05T09:31:00.000Z');
    expect(provider.normalizeWebhook(native, raw)).toEqual(normalized);
  });

  it('maps timeout, cancellation, blocked, and authorization lifecycle webhooks conservatively', () => {
    const base = { webhook_type: 'payment', created_at: '2026-10-05T09:30:00Z' };
    const eventType = (event: string, status: string) =>
      (provider.normalizeWebhook({ ...base, event, status }) as Record<string, unknown>).eventType;

    expect(eventType('payment.incomplete', 'incomplete')).toBe('payment.timeout');
    expect(eventType('payment.cancelled', 'cancelled')).toBe('payment.cancelled');
    expect(eventType('payment.blocked', 'blocked')).toBe('payment.failed');
    expect(eventType('payment.auth_needed', 'auth_needed')).toBe('payment.processing');
  });

  it('rejects inconsistent webhook status or cross-environment evidence', () => {
    const base = {
      webhook_type: 'payment',
      event: 'payment.success',
      status: 'failed',
      mode: 'test',
      created_at: '2026-10-05T09:30:00Z',
    };
    expect(() => provider.normalizeWebhook(base)).toThrow('inconsistent');
    expect(() => provider.normalizeWebhook({ ...base, status: 'success', mode: 'live' })).toThrow(
      'environment',
    );
  });

  it('parses verification success only from uppercase payment status and integer cents', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        status: 'success',
        data: {
          chapa_reference: 'CHUNITREF',
          merchant_reference: 'abcdefghij1234567890',
          amount: 40000,
          currency: 'ETB',
          status: 'SUCCESS',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(provider.verifyPayment('CHUNITREF')).resolves.toEqual(
      expect.objectContaining({
        status: 'success',
        amount: { amountMinor: 40000, currency: 'ETB' },
        providerReference: 'CHUNITREF',
        merchantReference: 'abcdefghij1234567890',
      }),
    );
    const verificationRequest = fetchMock.mock.calls.at(0);
    if (!verificationRequest) throw new Error('Expected verification fetch call');
    expect(verificationRequest[0]).toBe('https://api.chapa.global/v2/payments/CHUNITREF/verify');
  });

  it('fails closed on environment/key mismatches and missing webhook configuration', async () => {
    process.env.CHAPA_ENVIRONMENT = 'live';
    vi.stubGlobal('fetch', vi.fn());
    await expect(
      provider.createPaymentIntent({
        paymentId: ulid(),
        paymentAttemptId: ulid(),
        orderId: ulid(),
        tenantId: ulid(),
        customerId: ulid(),
        amount: { amountMinor: 10000, currency: 'ETB' },
        method: 'mobile_money',
      }),
    ).rejects.toThrow('live mode requires');

    process.env.CHAPA_ENVIRONMENT = 'test';
    delete process.env.CHAPA_WEBHOOK_SECRET;
    expect(() => provider.verifyWebhookSignature({}, 'a'.repeat(64), Buffer.from('{}'))).toThrow(
      'webhook verification is not configured',
    );
  });

  it('accepts the brief-name environment aliases when canonical names are unset', async () => {
    // CHAPA_SECRET_KEY, CHAPA_BASE_URL and CHAPA_ENV are supported aliases.
    // The canonical CHAPA_PRIVATE_KEY / CHAPA_API_BASE_URL / CHAPA_ENVIRONMENT
    // names continue to take precedence where both are present.
    delete process.env.CHAPA_PRIVATE_KEY;
    delete process.env.CHAPA_ENVIRONMENT;
    process.env.CHAPA_SECRET_KEY = PRIVATE_KEY;
    process.env.CHAPA_ENV = 'test';
    process.env.CHAPA_BASE_URL = 'https://chapa-alias.example/v2';

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () =>
        JSON.stringify({
          status: 'success',
          data: { checkout_url: 'https://checkout.chapa.global/pay/aliasref123' },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await provider.createPaymentIntent({
      paymentId: '01HGW3H9Q0K5XN8Y7Z3HGW3H9Q',
      paymentAttemptId: '01HGW3H9Q0K5XN8Y7Z3HGW3H9R',
      orderId: '01HGW3H9Q0K5XN8Y7Z3HGW3H9S',
      amount: { amountMinor: 130_000, currency: 'ETB' },
      method: 'mobile_money',
      returnUrl: 'https://storefront.example/checkout/return',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://chapa-alias.example/v2/payments/hosted',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(result.clientAction).toEqual({
      type: 'redirect',
      url: 'https://checkout.chapa.global/pay/aliasref123',
    });
    expect(result.providerPayload).toMatchObject({ environment: 'test' });
  });
});
