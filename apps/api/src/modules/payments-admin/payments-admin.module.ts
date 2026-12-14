import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PaymentsAdminController } from './payments-admin.controller';
import { PaymentsAdminService } from './payments-admin.service';

/**
 * Read-only platform payments observability boundary.
 *
 * @remarks Separate from the customer/tenant payments module so no
 * mutation-capable payment endpoint shares this controller.
 */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [PaymentsAdminController],
  providers: [PaymentsAdminService],
})
export class PaymentsAdminModule {}
