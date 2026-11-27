import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { CartsModule } from '../carts/carts.module';
import { FulfillmentController } from './fulfillment.controller';
import { FulfillmentRepository } from './fulfillment.repository';
import { FulfillmentService } from './fulfillment.service';
import { LogisticsActorContextGuard } from './logistics-actor-context.guard';

@Module({
  imports: [PrismaModule, AuthModule, CartsModule],
  controllers: [FulfillmentController],
  providers: [FulfillmentRepository, FulfillmentService, LogisticsActorContextGuard],
  exports: [FulfillmentService],
})
export class FulfillmentModule {}
