import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { HealthController } from './health/health.controller';
import { HealthService } from './health/health.service';
import { RequestContextMiddleware } from './http/request-context.middleware';
import { RateLimitInterceptor } from './http/rate-limit/rate-limit.interceptor';
import { ObservabilityInterceptor } from './http/observability.interceptor';
import { ObservabilityModule } from './infrastructure/observability.module';
import { PrismaModule } from './prisma/prisma.module';
import { TenancyModule } from './tenancy/tenancy.module';
import { AuthModule } from './auth/auth.module';
import { CatalogModule } from './catalog/catalog.module';
import { OrdersModule } from './modules/orders/orders.module';
import { CheckoutModule } from './modules/checkout/checkout.module';
import { CartsModule } from './modules/carts/carts.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PaymentsAdminModule } from './modules/payments-admin/payments-admin.module';
import { AuditAdminModule } from './modules/audit-admin/audit-admin.module';
import { SystemHealthModule } from './modules/system-health/system-health.module';
import { ProfileAdminModule } from './modules/profile-admin/profile-admin.module';
import { FulfillmentModule } from './modules/fulfillment/fulfillment.module';
import { RedisModule } from './redis/redis.module';
import { SearchModule } from './modules/search/search.module';
import { RolesAdminModule } from './modules/roles-admin/roles-admin.module';
import { PoliciesAdminModule } from './modules/policies-admin/policies-admin.module';
import { SearchAdminModule } from './modules/search-admin/search-admin.module';
import { StaffAdminModule } from './modules/staff-admin/staff-admin.module';
import { TenantAdminModule } from './modules/tenant-admin/tenant-admin.module';
import { TenantStaffModule } from './modules/tenant-staff/tenant-staff.module';
import { FitmentModule } from './modules/fitment/fitment.module';
import { TenantSettingsModule } from './modules/tenant-settings/tenant-settings.module';
import { MerchantNotificationsModule } from './modules/merchant-notifications/merchant-notifications.module';
import { TenantAuditModule } from './modules/tenant-audit/tenant-audit.module';
import { TenantDashboardModule } from './modules/tenant-dashboard/tenant-dashboard.module';
import { TenantCatalogModule } from './modules/tenant-catalog/tenant-catalog.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { CustomerModule } from './modules/customer/customer.module';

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
    PaymentsAdminModule,
    AuditAdminModule,
    SystemHealthModule,
    ProfileAdminModule,
    FulfillmentModule,
    RedisModule,
    RolesAdminModule,
    PoliciesAdminModule,
    SearchModule,
    SearchAdminModule,
    StaffAdminModule,
    TenantAdminModule,
    TenantStaffModule,
    FitmentModule,
    TenantSettingsModule,
    MerchantNotificationsModule,
    TenantAuditModule,
    TenantDashboardModule,
    TenantCatalogModule,
    NotificationsModule,
    CustomerModule,
    ObservabilityModule,
  ],
  controllers: [HealthController],
  providers: [
    HealthService,
    // Observability is outermost so protective-control rejections are also
    // measured. Rate limiting and auth-context binding still execute after
    // route guards have established verified identity.
    { provide: APP_INTERCEPTOR, useClass: ObservabilityInterceptor },
    { provide: APP_INTERCEPTOR, useClass: RateLimitInterceptor },
  ],
})
export class AppModule implements NestModule {
  /**
   * Applies request-context middleware to all API routes.
   *
   * @param consumer - Nest middleware composition consumer.
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }
}
