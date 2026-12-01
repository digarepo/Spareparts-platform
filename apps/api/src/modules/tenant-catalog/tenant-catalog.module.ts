import { Module } from '@nestjs/common';

import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';
import { TenantCatalogController } from './tenant-catalog.controller';
import { TenantCatalogService } from './tenant-catalog.service';
import { TenantMediaService } from './media/tenant-media.service';
import { TenantMediaController, TenantMediaTransferController } from './media/tenant-media.controller';

/** Tenant catalog boundary (products list, detail, governed edits). */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [TenantCatalogController, TenantMediaController, TenantMediaTransferController],
  providers: [TenantCatalogService, TenantMediaService],
})
export class TenantCatalogModule {}
