import { Module } from '@nestjs/common';

import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';
import { TenantMediaService } from './media/tenant-media.service';
import {
  TenantMediaController,
  TenantMediaTransferController,
} from './media/tenant-media.controller';

/** Canonical catalog media boundary; duplicate tenant-catalog CRUD is retired. */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [TenantMediaController, TenantMediaTransferController],
  providers: [TenantMediaService],
  exports: [TenantMediaService],
})
export class TenantCatalogModule {}
