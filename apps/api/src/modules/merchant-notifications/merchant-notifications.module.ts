import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';
import { MerchantNotificationsController } from './merchant-notifications.controller';
import { MerchantNotificationsService } from './merchant-notifications.service';

@Module({
  imports: [AuthModule],
  controllers: [MerchantNotificationsController],
  providers: [MerchantNotificationsService],
})
export class MerchantNotificationsModule {}
