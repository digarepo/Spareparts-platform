import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';
import { MerchantProfileController } from './merchant-profile.controller';
import { TenantSettingsController } from './tenant-settings.controller';
import { TenantSettingsService } from './tenant-settings.service';

@Module({
  imports: [AuthModule],
  controllers: [TenantSettingsController, MerchantProfileController],
  providers: [TenantSettingsService],
})
export class TenantSettingsModule {}
