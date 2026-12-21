import { Module } from '@nestjs/common';
import { CatalogController } from '../http/controllers/catalog.controller';
import { CatalogService } from './catalog.service';
import { CatalogRepository } from './catalog.repository';
import { CatalogReadGuard } from './catalog-read.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { TenantCatalogModule } from '../modules/tenant-catalog/tenant-catalog.module';
import { InventoryModule } from '../modules/inventory/inventory.module';

/**
 * Module for catalog-related controllers and services.
 *
 * @remarks
 * - **Scope:** tenant
 * - **Authority:** orchestrates controllers and services
 * - **Threading/Async:** no async behavior at module level
 */
@Module({
  imports: [PrismaModule, AuthModule, TenantCatalogModule, InventoryModule],
  controllers: [CatalogController],
  providers: [CatalogService, CatalogRepository, CatalogReadGuard],
  exports: [CatalogService],
})
export class CatalogModule {}
