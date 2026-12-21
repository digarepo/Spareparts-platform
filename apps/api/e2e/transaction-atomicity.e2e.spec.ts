import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuthContextManager } from '../src/prisma/auth-context.extension';

/**
 * Interactive transactions must be atomic: a failure anywhere inside the
 * callback rolls back every write of that transaction. Regression coverage
 * for the defect in which the RLS query extension re-dispatched each
 * operation into its own independent wrapper transaction, committing writes
 * individually even when later operations failed.
 */
describe('Interactive transaction atomicity', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let prismaService: PrismaService;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    prisma = createPrismaClient(adminDatabaseUrl);
    await prisma.$connect();

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    prismaService = app.get(PrismaService);

    for (const status of [
      { code: 'draft', label: 'Draft', isPublic: false, isOrderable: false, sortOrder: 1 },
      { code: 'published', label: 'Published', isPublic: true, isOrderable: true, sortOrder: 2 },
      { code: 'inactive', label: 'Inactive', isPublic: false, isOrderable: false, sortOrder: 3 },
    ]) {
      await prisma.productStatus.upsert({
        where: { code: status.code },
        create: status,
        update: status,
      });
    }
  });

  afterAll(async () => {
    if (app) await app.close();
    await prisma.$disconnect();
  });

  async function tenantContext(tenantId: string) {
    return {
      accountId: ulid(),
      identityId: ulid(),
      scope: 'tenant',
      tenantId,
    };
  }

  it('rolls back every write when a later operation in the transaction fails', async () => {
    const tenantId = ulid();
    await prisma.tenant.create({ data: { id: tenantId, name: `Atomicity ${tenantId.slice(-4)}` } });
    const context = await tenantContext(tenantId);
    const firstProductId = ulid();
    const sharedSlug = `atomicity-${ulid().slice(-8).toLowerCase()}`;

    await expect(
      AuthContextManager.withContext(context, () =>
        prismaService.db.$transaction(async (tx) => {
          await tx.product.create({
            data: { id: firstProductId, tenantId, slug: sharedSlug, name: 'First' },
          });
          // Unique slug per tenant: the second insert violates the constraint
          // and must abort the whole transaction, including the first insert.
          await tx.product.create({
            data: { id: ulid(), tenantId, slug: sharedSlug, name: 'Duplicate' },
          });
        }),
      ),
    ).rejects.toThrow();

    expect(await prisma.product.findFirst({ where: { id: firstProductId } })).toBeNull();
  });

  it('rolls back writes when the callback itself throws after writes', async () => {
    const tenantId = ulid();
    await prisma.tenant.create({ data: { id: tenantId, name: `Atomicity ${tenantId.slice(-4)}` } });
    const context = await tenantContext(tenantId);
    const productId = ulid();

    await expect(
      AuthContextManager.withContext(context, () =>
        prismaService.db.$transaction(async (tx) => {
          await tx.product.create({
            data: {
              id: productId,
              tenantId,
              slug: `atomicity-${ulid().slice(-8).toLowerCase()}`,
              name: 'Doomed',
            },
          });
          throw new Error('forced mid-transaction failure');
        }),
      ),
    ).rejects.toThrow('forced mid-transaction failure');

    expect(await prisma.product.findFirst({ where: { id: productId } })).toBeNull();
  });

  it('commits every write of a successful transaction with RLS context applied', async () => {
    const tenantId = ulid();
    await prisma.tenant.create({ data: { id: tenantId, name: `Atomicity ${tenantId.slice(-4)}` } });
    const context = await tenantContext(tenantId);
    const firstId = ulid();
    const secondId = ulid();

    const readBack = await AuthContextManager.withContext(context, () =>
      prismaService.db.$transaction(async (tx) => {
        await tx.product.create({
          data: {
            id: firstId,
            tenantId,
            slug: `atomicity-${ulid().slice(-8).toLowerCase()}`,
            name: 'One',
          },
        });
        await tx.product.create({
          data: {
            id: secondId,
            tenantId,
            slug: `atomicity-${ulid().slice(-8).toLowerCase()}`,
            name: 'Two',
          },
        });
        // Reads inside the transaction observe its own writes through the
        // same transaction-local RLS binding.
        return tx.product.count({ where: { tenantId } });
      }),
    );

    expect(readBack).toBe(2);
    expect(await prisma.product.count({ where: { tenantId } })).toBe(2);
  });

  it('keeps tenant isolation inside interactive transactions', async () => {
    const ownTenantId = ulid();
    const otherTenantId = ulid();
    await prisma.tenant.create({
      data: { id: ownTenantId, name: `Atomicity ${ownTenantId.slice(-4)}` },
    });
    await prisma.tenant.create({
      data: { id: otherTenantId, name: `Atomicity ${otherTenantId.slice(-4)}` },
    });
    await prisma.product.create({
      data: {
        id: ulid(),
        tenantId: otherTenantId,
        slug: `atomicity-${ulid().slice(-8).toLowerCase()}`,
        name: 'Other tenant product',
      },
    });

    const context = await tenantContext(ownTenantId);
    const visible = await AuthContextManager.withContext(context, () =>
      prismaService.db.$transaction(async (tx) => {
        return tx.product.count({ where: { tenantId: otherTenantId } });
      }),
    );
    expect(visible).toBe(0);
  });
});
