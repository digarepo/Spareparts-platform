import {
  BadRequestException,
  Injectable,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { PaymentProviderPort } from '@spareparts/domains/payments';
import { ChapaPaymentProvider } from './chapa-payment.provider';
import { SandboxPaymentProvider } from './sandbox-payment.provider';
import { TelebirrPaymentProvider } from './telebirr.provider';

/**
 * Explicit provider registry and configuration boundary.
 *
 * @remarks Provider selection is server-controlled. Customer requests may name
 * a provider only as a preference among explicitly registered adapters; they
 * cannot supply credentials, provider URLs, references, or amounts.
 */
@Injectable()
export class PaymentProviderRegistry implements OnModuleInit {
  private readonly providers: ReadonlyMap<string, PaymentProviderPort>;

  constructor(
    sandbox: SandboxPaymentProvider,
    chapa: ChapaPaymentProvider,
    telebirr: TelebirrPaymentProvider,
  ) {
    const entries: Array<[string, PaymentProviderPort]> = [
      [sandbox.name, sandbox],
      [chapa.name, chapa],
      [telebirr.name, telebirr],
    ];
    this.providers = new Map(entries);
  }

  /** Fails fast when the explicitly selected production-shaped driver is misconfigured. */
  onModuleInit(): void {
    const driver = process.env.PAYMENT_PROVIDER_DRIVER ?? 'sandbox';
    if (!this.providers.has(driver)) {
      throw new ServiceUnavailableException(
        `Configured payment provider driver is not registered: ${driver}`,
      );
    }
    if (driver === 'chapa') {
      const chapa = this.providers.get('chapa');
      if (chapa instanceof ChapaPaymentProvider) chapa.assertConfiguration();
    }
    if (driver === 'telebirr') {
      const telebirr = this.providers.get('telebirr');
      if (telebirr instanceof TelebirrPaymentProvider) telebirr.assertConfiguration();
    }
    if (driver === 'sandbox' && process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException(
        'Sandbox payment provider cannot be used in production',
      );
    }
  }

  /** Returns the default provider selected by server configuration. */
  defaultProvider(): PaymentProviderPort {
    const driver = process.env.PAYMENT_PROVIDER_DRIVER ?? 'sandbox';
    const provider = this.providers.get(driver);
    if (!provider) {
      throw new ServiceUnavailableException(
        `Configured payment provider driver is not registered: ${driver}`,
      );
    }
    if (driver === 'sandbox' && process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException(
        'Sandbox payment provider cannot be used in production',
      );
    }
    return provider;
  }

  /** Returns a registered provider by name, or the configured default. */
  get(name?: string): PaymentProviderPort {
    if (!name) return this.defaultProvider();
    const provider = this.providers.get(name);
    if (!provider) {
      throw new BadRequestException(`Unsupported payment provider: ${name}`);
    }
    if (name === 'sandbox' && process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException(
        'Sandbox payment provider cannot be used in production',
      );
    }
    return provider;
  }

  /** Returns registered capability metadata for diagnostics/tests without exposing secrets. */
  capabilities(): Record<string, PaymentProviderPort['capabilities']> {
    return Object.fromEntries(
      [...this.providers.entries()].map(([name, provider]) => [name, provider.capabilities]),
    );
  }
}
