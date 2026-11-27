import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { HealthController } from './health/health.controller';
import { HealthService } from './health/health.service';
import { RequestContextMiddleware } from './http/request-context.middleware';
import { AuthContextInterceptor } from './auth/interceptors/auth-context.interceptor';
import { PrismaModule } from './prisma/prisma.module';
import { TenancyModule } from './tenancy/tenancy.module';
import { AuthModule } from './auth/auth.module';
import { CatalogModule } from './catalog/catalog.module';
import { OrdersModule } from './modules/orders/orders.module';
import { CheckoutModule } from './modules/checkout/checkout.module';
import { CartsModule } from './modules/carts/carts.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { FulfillmentModule } from './modules/fulfillment/fulfillment.module';
import { RedisModule } from './redis/redis.module';

/**
 * Root NestJS module for the API application.
 *
 * @remarks
 * This module is intentionally minimal. Production wiring (request context,
 * RLS, error mapping, etc.) is composed by importing feature/infrastructure
 * modules as Slice 5 is implemented.
 */
@Module({
  imports: [
    PrismaModule,
    TenancyModule,
    AuthModule,
    CatalogModule,
    OrdersModule,
    CheckoutModule,
    CartsModule,
    InventoryModule,
    PaymentsModule,
    FulfillmentModule,
    RedisModule,
  ],
  controllers: [HealthController],
  providers: [
    HealthService,
    // Runs after AuthGuard: publishes the verified AuthContext to ALS and
    // upgrades the anonymous RequestContext actor for guarded routes.
    { provide: APP_INTERCEPTOR, useClass: AuthContextInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }
}
