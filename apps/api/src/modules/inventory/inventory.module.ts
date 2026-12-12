import { ObservabilityModule } from '../../infrastructure/observability.module';
import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { InventoryQueryController } from './inventory-query.controller';
import { StockAdjustmentService } from './services/commands/stock-adjustment.service';
import { ReservationService } from './services/commands/reservation.service';
import { InventoryLifecycleService } from './services/commands/inventory-lifecycle.service';
import { InventoryRepository } from './repositories/inventory.repository';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';

/**
 * Inventory module with tenant-scoped stock commands.
 *
 * @remarks
 * - **Scope:** tenant
 * - **Authority:** AuthGuard + RLS-enforced repositories
 * - **Invariants:** strict tenant isolation, atomic audit trail
 */
@Module({
  imports: [ObservabilityModule, PrismaModule, AuthModule],
  controllers: [InventoryController, InventoryQueryController],
  providers: [
    StockAdjustmentService,
    ReservationService,
    InventoryLifecycleService,
    InventoryRepository,
  ],
  exports: [
    StockAdjustmentService,
    ReservationService,
    InventoryLifecycleService,
    InventoryRepository,
  ],
})
export class InventoryModule {}
