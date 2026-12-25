import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrderService } from './services/order.service';
import { OrderRepository } from './repositories/order.repository';
import { OrderReservationExpiryScheduler } from './order-reservation-expiry.scheduler';
import { ConfirmationShadowEvaluatorService } from './confirmation-policy/confirmation-shadow-evaluator.service';
import { ConfirmationShadowScheduler } from './confirmation-policy/confirmation-shadow.scheduler';
import { OrderEventDeliveryScheduler } from './order-events/order-event-delivery.scheduler';
import { OrderEventDeliveryService } from './order-events/order-event-delivery.service';
import { MerchantInboxWriter } from './order-events/merchant-inbox-writer';
import { OrderEventOperationsController } from './order-events/order-event-operations.controller';
import { OrderEventOperationsService } from './order-events/order-event-operations.service';
import { CartRepository } from './repositories/cart.repository';
import { ProductCatalogService } from '../catalog/services/product-catalog.service';
import { PasswordService } from '../../infrastructure/password.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';
import { CatalogModule } from '../../catalog/catalog.module';
import { CartsModule } from '../carts/carts.module';

/**
 * Orders module with comprehensive order management capabilities.
 *
 * @remarks
 * - **Scope:** Order lifecycle management and customer order operations
 * - **Authority:** Customer-owned orders with tenant isolation
 * - **Invariants:** Multi-tenant security, financial precision, audit trails
 * - **Dependencies:** Prisma for database, Catalog for product validation
 *
 * Features:
 * - Order creation from carts with Ethiopia VAT calculations
 * - Order status transitions with governance and audit
 * - Customer and tenant-scoped order queries
 * - Shipping information updates and tracking
 * - Production-grade error handling and logging
 */
@Module({
  imports: [PrismaModule, AuthModule, CatalogModule, CartsModule],
  controllers: [OrdersController, OrderEventOperationsController],
  providers: [
    OrderService,
    OrderRepository,
    CartRepository,
    ProductCatalogService,
    OrderReservationExpiryScheduler,
    OrderEventDeliveryService,
    OrderEventDeliveryScheduler,
    ConfirmationShadowEvaluatorService,
    ConfirmationShadowScheduler,
    MerchantInboxWriter,
    OrderEventOperationsService,
    PasswordService,
  ],
  exports: [OrderService, OrderRepository],
})
export class OrdersModule {}
