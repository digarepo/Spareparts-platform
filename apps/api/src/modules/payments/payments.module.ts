import { ObservabilityModule } from '../../infrastructure/observability.module';
import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { RedisModule } from '../../redis/redis.module';
import { IdempotencyService } from '../../shared/services/idempotency.service';
import { CartsModule } from '../carts/carts.module';
import { PaymentRepository } from './payment.repository';
import { PaymentsController } from './payments.controller';
import { PaymentsWebhookController } from './payments-webhook.controller';
import { PaymentsService } from './payments.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentReconciliationScheduler } from './payment-reconciliation.scheduler';
import { DisabledPaymentProvider } from './providers/disabled-payment.provider';
import { SandboxPaymentProvider } from './providers/sandbox-payment.provider';
import { ChapaPaymentProvider } from './providers/chapa-payment.provider';
import { TelebirrPaymentProvider } from './providers/telebirr.provider';
import { PaymentProviderRegistry } from './providers/payment-provider.registry';
import { OrderReconciliationPort } from '@spareparts/domains/payments';
import { DurableOrderReconciliationPort } from './reconciliation/durable-order-reconciliation.port';

/**
 * Payment module for obligation-scoped intent initiation, status queries,
 * and replay-safe provider webhook ingestion.
 */
@Module({
  imports: [ObservabilityModule, PrismaModule, AuthModule, CartsModule, RedisModule],
  controllers: [PaymentsController, PaymentsWebhookController],
  providers: [
    PaymentsService,
    PaymentReconciliationService,
    PaymentReconciliationScheduler,
    PaymentRepository,
    IdempotencyService,
    DisabledPaymentProvider,
    SandboxPaymentProvider,
    ChapaPaymentProvider,
    TelebirrPaymentProvider,
    PaymentProviderRegistry,
    { provide: OrderReconciliationPort, useClass: DurableOrderReconciliationPort },
  ],
  exports: [
    PaymentsService,
    PaymentReconciliationService,
    PaymentRepository,
    PaymentProviderRegistry,
  ],
})
export class PaymentsModule {}
