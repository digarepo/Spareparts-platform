import { ObservabilityModule } from '../../infrastructure/observability.module';
import { Module } from '@nestjs/common';
import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';
import { CheckoutGuard } from './guards/checkout.guard';
import { CartRepository } from '../orders/repositories/cart.repository';
import { PrismaModule } from '../../prisma/prisma.module';
import { IdempotencyService } from '../../shared/services/idempotency.service';
import { OrdersModule } from '../orders/orders.module';
import { CartsModule } from '../carts/carts.module';
import { AuthModule } from '../../auth/auth.module';
import { RedisModule } from '../../redis/redis.module';
import { MailModule } from '../../mail/mail.module';
import { PaymentsModule } from '../payments/payments.module';

/**
 * Checkout module with comprehensive cart-to-order conversion capabilities.
 *
 * @remarks
 * - **Scope:** Checkout operations with idempotency and governance
 * - **Authority:** Customer checkout with explicit intent confirmation
 * - **Invariants:** No duplicate orders, no ghost orders, financial integrity
 * - **Dependencies:** Prisma for database, Catalog for product validation, Orders for order creation
 *
 * Features:
 * - Idempotent checkout with idempotency keys
 * - Cart validation and inventory verification
 * - Single-use checkout tokens
 * - Comprehensive audit logging
 * - Production-grade error handling
 */
@Module({
  imports: [
    ObservabilityModule,
    PrismaModule,
    OrdersModule,
    CartsModule,
    AuthModule,
    RedisModule,
    MailModule,
    PaymentsModule,
  ],
  controllers: [CheckoutController],
  providers: [CheckoutService, CheckoutGuard, CartRepository, IdempotencyService],
  exports: [CheckoutService, CheckoutGuard],
})
export class CheckoutModule {}
