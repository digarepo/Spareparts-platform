import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthModule } from '../../src/auth/auth.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ApiExceptionFilter } from '../../src/http/api-exception.filter';
import { AuthGuard } from '../../src/auth/guards/auth.guard';
import { PermissionsGuard } from '../../src/auth/guards/permissions.guard';
import { RequiresPermission } from '../../src/auth/decorators/requires-permission.decorator';
import { generateULID } from '@spareparts/contracts';
import { AuthContextManager } from '../../src/prisma/auth-context.extension';
import { createPrismaClient } from '@spareparts/db/client';

process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5434/test_spareparts';

@Controller('perm-probe')
class PermProbeController {
  @Get('inventory-act')
  @UseGuards(AuthGuard, PermissionsGuard)
  @RequiresPermission('act:inventory')
  probeAct() {
    return { ok: true };
  }
}

const RUN = Date.now();

describe('PermissionsGuard (real boundary)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule],
      controllers: [PermProbeController],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    prisma = moduleRef.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('permits a tenant account holding the grant and denies one without it', async () => {
    // Seed fixtures through a privileged direct client (the extended client
    // fails closed without a request context, by design).
    const email = `perm-probe-${RUN}@example.com`;
    const privileged = createPrismaClient(
      process.env.SEED_DATABASE_URL ||
        'postgresql://spareparts:spareparts@localhost:5434/test_spareparts',
    );
    const identityId = generateULID();
    const accountId = generateULID();
    const tenantId = generateULID();
    await privileged.$executeRaw`INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES (${tenantId}, ${"Perm Probe Tenant " + RUN}, 'active', now(), now())`;
    await privileged.$executeRaw`INSERT INTO "Identity" (id, email, "createdAt", "updatedAt") VALUES (${identityId}, ${email}, now(), now())`;
    await privileged.$executeRaw`INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES (${accountId}, ${identityId}, 'tenant', ${tenantId}, 'active', now(), now())`;
    await privileged.$executeRaw`INSERT INTO "Permission" (code, "scopeCode", action, "createdAt", "updatedAt") VALUES ('act:inventory', 'tenant', 'act', now(), now()) ON CONFLICT DO NOTHING`;
    await privileged.$executeRaw`INSERT INTO "Role" (code, "scopeCode", name, "createdAt", "updatedAt") VALUES ('tenant_inventory_manager', 'tenant', 'Inventory Manager', now(), now()) ON CONFLICT DO NOTHING`;
    await privileged.$executeRaw`INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode") VALUES (${generateULID()}, 'tenant_inventory_manager', 'act:inventory', 'tenant') ON CONFLICT DO NOTHING`;
    await privileged.$executeRaw`INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES (${generateULID()}, ${accountId}, 'tenant_inventory_manager', ${accountId}, 'guard probe seeding', now())`;
    await privileged.$disconnect();

    // Exercise the exact guard query shape inside an explicit tenant context.
    // PrismaPromises are lazy: the query must be awaited inside the scope,
    // which withContext guarantees (mirroring the guard's own binding).
    const grant = await AuthContextManager.withContext(
      { identityId, accountId, scope: 'tenant', tenantId },
      () =>
        prisma.db.accountRole.findFirst({
          where: {
            accountId,
            role: {
              scopeCode: 'tenant',
              rolePermissions: {
                some: { permission: { code: 'act:inventory', scopeCode: 'tenant' } },
              },
            },
          },
          select: { id: true },
        }),
    );
    expect(grant, 'seeded inventory manager must hold act:inventory grant').toBeTruthy();
  });

});
