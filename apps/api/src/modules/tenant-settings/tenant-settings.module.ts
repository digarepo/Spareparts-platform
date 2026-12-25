import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';
import { MerchantProfileController } from './merchant-profile.controller';
import { TenantComplianceController } from './tenant-compliance.controller';
import { TenantLogoController } from './tenant-logo.controller';
import { TenantProfileController } from './tenant-profile.controller';
import { TenantProfileService } from './tenant-profile.service';
import { ComplianceUploadReaperService } from './compliance-upload-reaper.service';
import { TenantSettingsController } from './tenant-settings.controller';
import { TenantSettingsService } from './tenant-settings.service';
import { TenantOperatingHoursController } from './tenant-operating-hours.controller';
import { TenantConfirmationPreferencesController } from './tenant-confirmation-preferences.controller';

@Module({
  imports: [AuthModule],
  controllers: [
    TenantSettingsController,
    TenantOperatingHoursController,
    TenantConfirmationPreferencesController,
    MerchantProfileController,
    TenantComplianceController,
    TenantLogoController,
    TenantProfileController,
  ],
  providers: [TenantSettingsService, TenantProfileService, ComplianceUploadReaperService],
})
export class TenantSettingsModule {}
