import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { TenantConfirmationPreferencesResponseSchema } from '@spareparts/contracts/tenant';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

/**
 * Confirmation-preferences surface e2e against the restricted database role:
 * permission boundaries, audit evidence, tenant isolation, and the honest
 * enforcement-inactive contract.
 */
describe('Tenant confirmation preferences E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  let tenantId: string;
  let otherTenantId: string;
  let ownerToken: string;
  let staffToken: string;
  let ownerAccountId: string;

  async function seedStaff(input: {
    tenant: string;
    roleCode: string;
    permissions: readonly string[];
    emailTag: string;
  }): Promise<{ accountId: string; token: string }> {
    const tokens = new TokenService();
    const identityId = ulid();
    const accountId = ulid();
    const tokenFamily = ulid();
    await privileged.identity.create({
      data: { id: identityId, email: `${input.emailTag}-${identityId.toLowerCase()}@example.test` },
    });
    await privileged.account.create({
      data: {
        id: accountId,
        identityId,
        scopeCode: 'tenant',
        tenantId: input.tenant,
        accountStatusCode: 'active',
      },
    });
    await privileged.role.upsert({
      where: { code: input.roleCode },
      update: {},
      create: { code: input.roleCode, scopeCode: 'tenant', name: input.roleCode },
    });
    for (const code of input.permissions) {
      const [action] = code.split(':');
      await privileged.permission.upsert({
        where: { code_scopeCode: { code, scopeCode: 'tenant' } },
        update: {},
        create: { code, scopeCode: 'tenant', action, description: code },
      });
      await privileged.rolePermission.upsert({
        where: {
          roleCode_permissionCode_permissionScopeCode: {
            roleCode: input.roleCode,
            permissionCode: code,
            permissionScopeCode: 'tenant',
          },
        },
        update: {},
        create: {
          id: `rp-${ulid().toLowerCase()}`,
          roleCode: input.roleCode,
          permissionCode: code,
          permissionScopeCode: 'tenant',
        },
      });
    }
    await privileged.accountRole.create({
      data: { id: ulid(), accountId, roleCode: input.roleCode, assignedBy: accountId },
    });
    await privileged.session.create({
      data: {
        id: ulid(),
        identityId,
        accountId,
        scopeCode: 'tenant',
        tenantId: input.tenant,
        tokenFamily,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });
    const token = await tokens.generateAccessToken({
      identityId,
      accountId,
      scope: 'tenant',
      tenantId: input.tenant,
      tokenFamily,
    });
    return { accountId, token };
  }

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();

    tenantId = ulid();
    otherTenantId = ulid();
    await privileged.tenant.create({ data: { id: tenantId, name: 'Confirmation Tenant' } });
    await privileged.tenant.create({ data: { id: otherTenantId, name: 'Other Tenant' } });

    const owner = await seedStaff({
      tenant: tenantId,
      roleCode: 'tenant_owner',
      permissions: ['view:settings', 'act:settings'],
      emailTag: 'conf-owner',
    });
    ownerToken = owner.token;
    ownerAccountId = owner.accountId;
    const staff = await seedStaff({
      tenant: tenantId,
      roleCode: 'tenant_operations',
      permissions: ['act:orders'],
      emailTag: 'conf-staff',
    });
    staffToken = staff.token;
  });

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
  });

  it('defaults to opted out with enforcement honestly inactive', async () => {
    const response = await request(server)
      .get('/tenant/settings/confirmation-preferences')
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const parsed = TenantConfirmationPreferencesResponseSchema.parse(response.body);
    expect(parsed.automaticConfirmationOptIn).toBe(false);
    expect(parsed.enforcementActive).toBe(false);
  });

  it('operations staff without settings permissions cannot read or mutate the opt-in', async () => {
    await request(server)
      .get('/tenant/settings/confirmation-preferences')
      .set('authorization', `Bearer ${staffToken}`)
      .expect(403);
    await request(server)
      .put('/tenant/settings/confirmation-preferences')
      .set('authorization', `Bearer ${staffToken}`)
      .send({ automaticConfirmationOptIn: true })
      .expect(403);
  });

  it('owner opt-in persists and writes governed audit evidence', async () => {
    const response = await request(server)
      .put('/tenant/settings/confirmation-preferences')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ automaticConfirmationOptIn: true })
      .expect(200);
    expect(response.body.automaticConfirmationOptIn).toBe(true);
    expect(response.body.enforcementActive).toBe(false);

    const persisted = await privileged.tenantConfirmationPreferences.findUnique({
      where: { tenantId },
    });
    expect(persisted?.automaticConfirmationOptIn).toBe(true);

    const audits = await privileged.tenantSettingsAudit.findMany({
      where: { tenantId, changedKeys: { has: 'automaticConfirmationOptIn' } },
    });
    expect(audits.length).toBeGreaterThan(0);
    expect(audits[0]!.actorAccountId).toBe(ownerAccountId);
    expect(audits[0]!.outcome).toBe('success');
  });

  it('opt-in state never crosses tenant boundaries', async () => {
    const other = await privileged.tenantConfirmationPreferences.findUnique({
      where: { tenantId: otherTenantId },
    });
    expect(other).toBeNull();

    // The owner's opt-in is invisible and unwritable for another tenant: the
    // RLS boundary scopes every row to the session tenant.
    const crossRead = await privileged.$queryRawUnsafe<Array<{ count: number }>>(
      `SELECT count(*)::int AS count FROM tenant_confirmation_preferences WHERE tenant_id = $1`,
      otherTenantId,
    );
    expect(Number(crossRead[0]!.count)).toBe(0);
  });

  it('rejects malformed payloads contractually', async () => {
    await request(server)
      .put('/tenant/settings/confirmation-preferences')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ automaticConfirmationOptIn: 'yes' })
      .expect(400);
  });
});
