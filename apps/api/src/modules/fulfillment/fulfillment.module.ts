import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { CartsModule } from '../carts/carts.module';
import { PaymentsModule } from '../payments/payments.module';
import { FulfillmentController } from './fulfillment.controller';
import { FulfillmentRepository } from './fulfillment.repository';
import { FulfillmentService } from './fulfillment.service';
import { ReceiptConfirmationService } from './receipt-confirmation.service';
import { ReceiptConfirmationRepository } from './receipt-confirmation.repository';
import { LogisticsActorContextGuard } from './logistics-actor-context.guard';

@Module({
  imports: [PrismaModule, AuthModule, CartsModule, PaymentsModule],
  controllers: [FulfillmentController],
  providers: [
    FulfillmentRepository,
    FulfillmentService,
    ReceiptConfirmationService,
    ReceiptConfirmationRepository,
    LogisticsActorContextGuard,
  ],
  exports: [FulfillmentService],
})
export class FulfillmentModule {}
