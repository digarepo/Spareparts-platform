import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { InventoryQueryController } from './inventory-query.controller';
import { StockAdjustmentService } from './services/commands/stock-adjustment.service';
import { ReservationService } from './services/commands/reservation.service';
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
  imports: [PrismaModule, AuthModule],
  controllers: [InventoryController, InventoryQueryController],
  providers: [StockAdjustmentService, ReservationService, InventoryRepository],
  exports: [StockAdjustmentService, ReservationService, InventoryRepository],
})
export class InventoryModule {}
