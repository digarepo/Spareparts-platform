import { Module } from '@nestjs/common';
import { CartsController } from './carts.controller';
import { CartsService } from './carts.service';
import { GuestSessionService } from './guest-session.service';
import { CustomerContextGuard } from './customer-context.guard';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';

/**
 * Server cart module.
 *
 * @remarks
 * - **Scope:** Customer-context cart lifecycle (customer JWT or guest
 *   possession token).
 * - **Authority:** Server cart is authoritative for checkout.
 * - **Invariants:** Guest access flows through the bounded
 *   `app.*` bootstrap functions only; every cart row stays isolated by
 *   the synthetic or real customer context at RLS.
 */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [CartsController],
  providers: [CartsService, GuestSessionService, CustomerContextGuard],
  exports: [CartsService, GuestSessionService, CustomerContextGuard],
})
export class CartsModule {}
