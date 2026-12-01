import { Module } from '@nestjs/common';

import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';
import { TenantCatalogController } from './tenant-catalog.controller';
import { TenantCatalogService } from './tenant-catalog.service';

/** Tenant catalog boundary (products list, detail, governed edits). */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [TenantCatalogController],
  providers: [TenantCatalogService],
})
export class TenantCatalogModule {}
