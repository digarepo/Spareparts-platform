import { afterEach, describe, expect, it } from 'vitest';
import { ChapaPaymentProvider } from '../providers/chapa-payment.provider';
import { DisabledPaymentProvider } from '../providers/disabled-payment.provider';
import { PaymentProviderRegistry } from '../providers/payment-provider.registry';
import { SandboxPaymentProvider } from '../providers/sandbox-payment.provider';
import { TelebirrPaymentProvider } from '../providers/telebirr.provider';

describe('PaymentProviderRegistry', () => {
  const originalEnvironment = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnvironment };
  });

  function registry(): PaymentProviderRegistry {
    return new PaymentProviderRegistry(
      new SandboxPaymentProvider(),
      new ChapaPaymentProvider(),
      new TelebirrPaymentProvider(),
      new DisabledPaymentProvider(),
    );
  }

  it('uses the sandbox only as the explicit non-production default', () => {
    delete process.env.PAYMENT_PROVIDER_DRIVER;
    process.env.NODE_ENV = 'test';
    expect(registry().defaultProvider().name).toBe('sandbox');

    process.env.NODE_ENV = 'production';
    expect(() => registry().defaultProvider()).toThrow('cannot be used in production');
  });

  it('returns explicitly registered providers and rejects unregistered provider names', () => {
    process.env.NODE_ENV = 'test';
    expect(registry().get('chapa').name).toBe('chapa');
    expect(registry().get('telebirr').name).toBe('telebirr');
    expect(() => registry().get('unknown-provider')).toThrow('Unsupported payment provider');
  });

  it('exposes capability metadata without credential material', () => {
    const capabilities = registry().capabilities();
    expect(capabilities.sandbox?.webhookSignatureScheme).toBe('canonical-json-hmac');
    expect(capabilities.chapa?.webhookSignatureScheme).toBe('raw-body-hmac');
    expect(capabilities.chapa?.serverSideVerification).toBe(true);
    expect(capabilities.telebirr?.webhookSignatureScheme).toBe('payload-rsa-pss');
    expect(JSON.stringify(capabilities)).not.toContain('CHAPA_TEST');
  });

  it('fails fast when chapa is selected without complete test configuration', () => {
    process.env.PAYMENT_PROVIDER_DRIVER = 'chapa';
    process.env.NODE_ENV = 'test';
    delete process.env.CHAPA_PRIVATE_KEY;
    delete process.env.CHAPA_WEBHOOK_SECRET;
    expect(() => registry().onModuleInit()).toThrow('not configured');
  });

  it('fails fast when telebirr is selected without complete configuration', () => {
    process.env.PAYMENT_PROVIDER_DRIVER = 'telebirr';
    process.env.NODE_ENV = 'test';
    delete process.env.TELEBIRR_FABRIC_APP_ID;
    delete process.env.TELEBIRR_APP_SECRET;
    delete process.env.TELEBIRR_MERCHANT_APP_ID;
    delete process.env.TELEBIRR_MERCHANT_CODE;
    delete process.env.TELEBIRR_NOTIFY_URL;
    expect(() => registry().onModuleInit()).toThrow('must be configured');
  });

  it('fails fast for configured but unregistered provider drivers', () => {
    process.env.PAYMENT_PROVIDER_DRIVER = 'unknown-provider';
    expect(() => registry().onModuleInit()).toThrow('not registered');
  });

  it('accepts a complete chapa test configuration without exposing secrets', () => {
    process.env.PAYMENT_PROVIDER_DRIVER = 'chapa';
    process.env.NODE_ENV = 'test';
    process.env.CHAPA_ENVIRONMENT = 'test';
    process.env.CHAPA_PRIVATE_KEY = 'CHAPA_TEST_PRIV_registry_test';
    process.env.CHAPA_WEBHOOK_SECRET = 'registry-webhook-secret';
    expect(() => registry().onModuleInit()).not.toThrow();
  });
});
