import {
  constants as cryptoConstants,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
} from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ulid } from 'ulid';
import { TelebirrPaymentProvider } from '../providers/telebirr.provider';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' }).toString();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function canonical(
  fields: Record<string, unknown>,
  exclude = new Set(['sign', 'sign_type']),
): string {
  const flattened = new Map<string, string>();
  for (const [key, value] of Object.entries(fields)) {
    if (exclude.has(key) || value === undefined || value === null || value === '') continue;
    if (key === 'biz_content' && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [nestedKey, nestedValue] of Object.entries(value as Record<string, unknown>)) {
        if (nestedValue !== undefined && nestedValue !== null && nestedValue !== '') {
          flattened.set(nestedKey, String(nestedValue));
        }
      }
    } else if (typeof value !== 'object') {
      flattened.set(key, String(value));
    }
  }
  return [...flattened.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

function rsaSign(message: string): string {
  return cryptoSign('sha256', Buffer.from(message), {
    key: PRIVATE_KEY,
    padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
    saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST,
  }).toString('base64');
}

function rsaVerify(message: string, signature: string): boolean {
  return cryptoVerify(
    'sha256',
    Buffer.from(message),
    {
      key: PUBLIC_KEY,
      padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
      saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST,
    },
    Buffer.from(signature, 'base64'),
  );
}

function configureEnvironment(): void {
  process.env.TELEBIRR_ENVIRONMENT = 'test';
  process.env.TELEBIRR_FABRIC_APP_ID = 'fabric-app-id';
  process.env.TELEBIRR_APP_SECRET = 'unit-test-app-secret';
  process.env.TELEBIRR_MERCHANT_APP_ID = 'merchant-app-id';
  process.env.TELEBIRR_MERCHANT_CODE = '123456';
  process.env.TELEBIRR_NOTIFY_URL = 'https://api.example.test/payments/webhook/telebirr';
  process.env.TELEBIRR_PRIVATE_KEY = PRIVATE_KEY;
  process.env.TELEBIRR_PUBLIC_KEY = PUBLIC_KEY;
}

describe('TelebirrPaymentProvider', () => {
  const originalEnvironment = { ...process.env };
  let provider: TelebirrPaymentProvider;

  beforeEach(() => {
    configureEnvironment();
    provider = new TelebirrPaymentProvider();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...originalEnvironment };
  });

  it('creates a signed preorder and signs exactly the five hosted-checkout fields', async () => {
    const paymentSessionId = ulid();
    const responses = [
      { token: 'fabric-token', expirationDate: String(Date.now() + 3_600_000) },
      { code: '0', biz_content: { prepay_id: 'PREPAYUNIT123' } },
    ];
    const fetchMock = vi.fn(async (_input: unknown, _init?: RequestInit) =>
      jsonResponse(responses.shift()),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await provider.createPaymentSession({
      paymentSessionId,
      customerId: ulid(),
      orderIds: [ulid()],
      totalAmount: { amountMinor: 25005, currency: 'ETB' },
      method: 'mobile_money',
      returnUrl: 'https://storefront.example/payment/return',
    });

    expect(result.providerSessionReference).toBe(`S${paymentSessionId}`);
    expect(result.clientAction.type).toBe('redirect');
    expect(result.clientAction.url).toContain('developerportal.ethiotelebirr.et:38443');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const preorderCall = fetchMock.mock.calls[1];
    if (!preorderCall) throw new Error('Expected preorder fetch call');
    const preorder = JSON.parse(String(preorderCall[1]?.body)) as Record<string, unknown>;
    expect((preorder.biz_content as Record<string, unknown>).total_amount).toBe('250.05');
    expect((preorder.biz_content as Record<string, unknown>).merch_order_id).toBe(
      `S${paymentSessionId}`,
    );
    expect((preorder.biz_content as Record<string, unknown>).notify_url).toBe(
      'https://api.example.test/payments/webhook/telebirr',
    );
    expect(preorder.sign_type).toBe('SHA256WithRSA');
    expect(rsaVerify(canonical(preorder), String(preorder.sign))).toBe(true);

    const checkoutUrl = new URL(String(result.clientAction.url));
    const checkoutFields = Object.fromEntries(
      ['appid', 'merch_code', 'nonce_str', 'prepay_id', 'timestamp'].map((key) => [
        key,
        checkoutUrl.searchParams.get(key),
      ]),
    );
    expect(rsaVerify(canonical(checkoutFields), String(checkoutUrl.searchParams.get('sign')))).toBe(
      true,
    );
    expect(checkoutUrl.searchParams.get('sign_type')).toBe('SHA256WithRSA');
    expect(checkoutUrl.searchParams.get('version')).toBe('1.0');
    expect(checkoutUrl.searchParams.get('trade_type')).toBe('Checkout');
    expect(checkoutUrl.searchParams.get('redirect_url')).toBeNull();
    expect(result.providerPayload?.merchantReference).toBe(`S${paymentSessionId}`);
  });

  it('verifies and normalizes signed payment notifications with internal session identity', () => {
    const paymentSessionId = ulid();
    const notification = {
      merch_order_id: `S${paymentSessionId}`,
      payment_order_id: 'TBORDER123',
      transId: 'SMS12345',
      trade_status: 'Completed',
      total_amount: '250.05',
      trans_currency: 'ETB',
      trans_end_time: '1760000000000',
      notify_time: '1760000000000',
      sign_type: 'SHA256WithRSA',
    } as Record<string, unknown>;
    const aliased = { ...notification, trans_id: notification.transId };
    delete (aliased as Record<string, unknown>).transId;
    notification.sign = rsaSign(canonical(aliased));

    expect(provider.verifyWebhookSignature(notification, undefined)).toBe(true);
    expect(
      provider.verifyWebhookSignature({ ...notification, total_amount: '250.06' }, undefined),
    ).toBe(false);

    const normalized = provider.normalizeWebhook(notification) as Record<string, unknown>;
    expect(normalized.provider).toBe('telebirr');
    expect(normalized.eventType).toBe('payment.succeeded');
    expect(normalized.paymentSessionId).toBe(paymentSessionId);
    expect(normalized.providerReference).toBe(`S${paymentSessionId}`);
    expect(normalized.providerEventId).toMatch(/^telebirr_[a-f0-9]{64}$/);
    const payload = normalized.payload as Record<string, unknown>;
    expect(payload.amount).toBe(25005);
    expect(payload.currency).toBe('ETB');
    expect(provider.normalizeWebhook(notification)).toEqual(normalized);
  });

  it('verifies payment status server-side using merchant order identity', async () => {
    const merchantOrderId = `S${ulid()}`;
    const responses = [
      { token: 'fabric-token', expirationDate: String(Date.now() + 3_600_000) },
      {
        code: '0',
        biz_content: {
          merch_order_id: merchantOrderId,
          trade_status: 'Completed',
          total_amount: '250.05',
          trans_currency: 'ETB',
          payment_order_id: 'TBORDER123',
        },
      },
    ];
    const fetchMock = vi.fn(async (_input: unknown, _init?: RequestInit) =>
      jsonResponse(responses.shift()),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(provider.verifyPayment(merchantOrderId)).resolves.toEqual(
      expect.objectContaining({
        status: 'success',
        amount: { amountMinor: 25005, currency: 'ETB' },
        providerReference: merchantOrderId,
        merchantReference: merchantOrderId,
      }),
    );
    const queryInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const query = JSON.parse(String(queryInit.body)) as Record<string, unknown>;
    expect((query.biz_content as Record<string, unknown>).merch_order_id).toBe(merchantOrderId);
    expect(rsaVerify(canonical(query), String(query.sign))).toBe(true);
  });

  it('accepts Telebirr-issued bare base64 DER keys and normalizes them to PEM', () => {
    process.env.TELEBIRR_PRIVATE_KEY = privateKey
      .export({ type: 'pkcs8', format: 'der' })
      .toString('base64');
    process.env.TELEBIRR_PUBLIC_KEY = publicKey
      .export({ type: 'spki', format: 'der' })
      .toString('base64');
    provider = new TelebirrPaymentProvider();
    expect(() => provider.assertConfiguration()).not.toThrow();
  });

  it('fails closed for incomplete or malformed configuration', () => {
    delete process.env.TELEBIRR_NOTIFY_URL;
    expect(() => provider.assertConfiguration()).toThrow('TELEBIRR_NOTIFY_URL');

    configureEnvironment();
    process.env.TELEBIRR_PRIVATE_KEY = 'not-a-private-key';
    provider = new TelebirrPaymentProvider();
    expect(() => provider.assertConfiguration()).toThrow('RSA keys');
  });
});
