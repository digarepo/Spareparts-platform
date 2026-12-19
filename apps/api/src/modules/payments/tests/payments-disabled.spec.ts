import { ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChapaPaymentProvider } from '../providers/chapa-payment.provider';
import { DisabledPaymentProvider } from '../providers/disabled-payment.provider';
import { PaymentProviderRegistry } from '../providers/payment-provider.registry';
import { SandboxPaymentProvider } from '../providers/sandbox-payment.provider';
import { TelebirrPaymentProvider } from '../providers/telebirr.provider';
import { PaymentReconciliationService } from '../payment-reconciliation.service';
import { PaymentsService } from '../payments.service';

const ORDER_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const TENANT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAX';

/**
 * Disabled-mode payment boundary: `PAYMENT_PROVIDER_DRIVER=disabled` must
 * boot in production while every online payment operation fails closed.
 */
describe('payments disabled mode', () => {
  const originalEnvironment = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnvironment };
    vi.restoreAllMocks();
  });

  function registry(): PaymentProviderRegistry {
    return new PaymentProviderRegistry(
      new SandboxPaymentProvider(),
      new ChapaPaymentProvider(),
      new TelebirrPaymentProvider(),
      new DisabledPaymentProvider(),
    );
  }

  /** Dependency that throws if any property is touched, proving no side effects. */
  function untouched(): never {
    return new Proxy({} as never, {
      get() {
        throw new Error('dependency must not be used when payments are disabled');
      },
    });
  }

  async function expectUnavailable(work: () => Promise<unknown> | unknown) {
    try {
      await work();
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      return;
    }
    throw new Error('expected ServiceUnavailableException');
  }

  it('boots in production without provider credentials', () => {
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_PROVIDER_DRIVER = 'disabled';
    delete process.env.CHAPA_PRIVATE_KEY;
    delete process.env.CHAPA_WEBHOOK_SECRET;
    const reg = registry();
    expect(() => reg.onModuleInit()).not.toThrow();
    expect(reg.paymentsDisabled()).toBe(true);
    expect(reg.defaultProvider().name).toBe('disabled');
  });

  it('rejects named providers while disabled even with valid credentials retained', () => {
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_PROVIDER_DRIVER = 'disabled';
    process.env.CHAPA_ENVIRONMENT = 'test';
    process.env.CHAPA_PRIVATE_KEY = 'CHAPA_TEST_PRIV_retained';
    process.env.CHAPA_WEBHOOK_SECRET = 'retained-webhook-secret';
    const reg = registry();
    for (const name of ['chapa', 'telebirr', 'sandbox']) {
      expect(() => reg.get(name)).toThrow(ServiceUnavailableException);
    }
    expect(reg.get('disabled').name).toBe('disabled');
  });

  it('disabled provider fails closed for initiation, sessions, verification and webhooks', async () => {
    const provider = new DisabledPaymentProvider();
    expect(provider.capabilities.methods).toEqual([]);
    expect(provider.verifyWebhookSignature({}, 'any-signature')).toBe(false);
    await expectUnavailable(() => provider.createPaymentIntent({} as never));
    await expectUnavailable(() => provider.createPaymentSession({} as never));
    await expectUnavailable(() => provider.verifyPayment('ref'));
  });

  it('rejects payment initiation, sessions and webhooks without touching persistence', async () => {
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_PROVIDER_DRIVER = 'disabled';
    const service = new PaymentsService(
      untouched(),
      untouched(),
      registry(),
      untouched(),
      untouched(),
      untouched(),
      { incrementCounter: vi.fn(), observeLatency: vi.fn() } as never,
    );
    await expectUnavailable(() =>
      service.initiatePayment({
        customerId: 'cust-1',
        body: {
          orderId: ORDER_ID,
          tenantId: TENANT_ID,
          method: 'mobile_money',
          idempotencyKey: 'disabled-mode-intent-1',
        },
        idempotencyKeyHeader: undefined,
      }),
    );
    await expectUnavailable(() =>
      service.initiatePaymentSession({
        customerId: 'cust-1',
        body: {
          orderIds: [ORDER_ID],
          method: 'mobile_money',
          idempotencyKey: 'disabled-mode-session-1',
        },
        idempotencyKeyHeader: undefined,
      }),
    );
    await expectUnavailable(() => service.processWebhook({}, 'sig', 'chapa'));
    await expectUnavailable(() => service.processWebhook({}, 'sig', 'disabled'));
  });

  it('reconciliation performs no provider or persistence work while disabled', async () => {
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_PROVIDER_DRIVER = 'disabled';
    const service = new PaymentReconciliationService(untouched(), registry(), untouched());
    const result = await service.run({ provider: 'disabled' });
    expect(result).toMatchObject({
      scanned: 0,
      reconciled: 0,
      pending: 0,
      mismatched: 0,
      skipped: 0,
      duplicates: 0,
      errors: 0,
      items: [],
    });
  });

  it('reports no online methods while disabled', () => {
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_PROVIDER_DRIVER = 'disabled';
    const service = new PaymentsService(
      untouched(),
      untouched(),
      registry(),
      untouched(),
      untouched(),
      untouched(),
      { incrementCounter: vi.fn(), observeLatency: vi.fn() } as never,
    );
    expect(service.listPaymentMethods()).toEqual({ methods: [] });
  });
});
