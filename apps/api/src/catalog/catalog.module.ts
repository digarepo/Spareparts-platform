import { Module } from "@nestjs/common";
import { CatalogController } from "../http/controllers/catalog.controller";
import { CatalogService } from "./catalog.service";
import { CatalogRepository } from "./catalog.repository";
import { PrismaModule } from "../prisma/prisma.module";
import { AuthModule } from "../auth/auth.module";

/**
 * Module for catalog-related controllers and services.
 *
 * @remarks
 * - **Scope:** tenant
 * - **Authority:** orchestrates controllers and services
 * - **Threading/Async:** no async behavior at module level
 */
@Module({
    imports: [PrismaModule, AuthModule],
    controllers: [CatalogController],
    providers: [CatalogService, CatalogRepository],
    exports: [CatalogService]
})
export class CatalogModule {}
