import {
  Controller,
  Get,
  NotFoundException,
  Param,
  UseGuards,
} from '@nestjs/common';

import { OptionalAuthGuard } from '../../auth/guards/optional-auth.guard';
import { TenantSettingsService } from './tenant-settings.service';

/**
 * Public customer-visible merchant profile endpoint.
 *
 * @remarks
 * Anonymous storefront traffic reads the merchant profile projection when
 * evaluating a seller. The projection exposes business identity data that is
 * already public in Ethiopian trade practice (TIN and license numbers appear
 * on invoices and displayed licenses). Only active tenants resolve; suspended
 * or unknown tenants return 404 so storefronts never present a merchant the
 * platform has suspended.
 */
@Controller('merchants')
export class MerchantProfileController {
  constructor(private readonly service: TenantSettingsService) {}

  @Get(':tenantId/profile')
  @UseGuards(OptionalAuthGuard)
  async getPublicProfile(@Param('tenantId') tenantId: string) {
    if (!tenantId) {
      throw new NotFoundException('Merchant not found');
    }
    return await this.service.getPublicProfile(tenantId);
  }
}
