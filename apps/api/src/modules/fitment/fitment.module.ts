import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';

import { FitmentRepository } from './fitment.repository';
import { FitmentService } from './fitment.service';
import { TenantFitmentController } from './tenant-fitment.controller';
import { PublicFitmentController } from './public-fitment.controller';
import { CustomerVehiclesController } from './customer-vehicles.controller';
import { FitmentAdminController } from './fitment-admin.controller';

/**
 * Domain AO fitment module: vehicle reference governance, merchant
 * compatibility and part-number declaration, public three-state evaluation,
 * and customer vehicle selections.
 */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [
    TenantFitmentController,
    PublicFitmentController,
    CustomerVehiclesController,
    FitmentAdminController,
  ],
  providers: [FitmentRepository, FitmentService],
  exports: [FitmentService],
})
export class FitmentModule {}
