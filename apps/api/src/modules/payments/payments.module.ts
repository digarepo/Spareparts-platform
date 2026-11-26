import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { CartsModule } from '../carts/carts.module';
import { PaymentRepository } from './payment.repository';
import { PaymentsController } from './payments.controller';
import { PaymentsWebhookController } from './payments-webhook.controller';
import { PaymentsService } from './payments.service';
import { SandboxPaymentProvider } from './providers/sandbox-payment.provider';
import { OrderReconciliationPort, PAYMENT_PROVIDER_PORT } from '@spareparts/domains/payments';
import { LoggingOrderReconciliationPort } from './reconciliation/logging-order-reconciliation.port';

/**
 * Payment module for obligation-scoped intent initiation, status queries,
 * and replay-safe provider webhook ingestion.
 */
@Module({
  imports: [PrismaModule, AuthModule, CartsModule],
  controllers: [PaymentsController, PaymentsWebhookController],
  providers: [
    PaymentsService,
    PaymentRepository,
    { provide: PAYMENT_PROVIDER_PORT, useClass: SandboxPaymentProvider },
    { provide: OrderReconciliationPort, useClass: LoggingOrderReconciliationPort },
  ],
  exports: [PaymentsService, PaymentRepository],
})
export class PaymentsModule {}
