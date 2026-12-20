import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

/**
 * Inventory-authoritative availability regression e2e.
 *
 * Proves the WS3 contract: operational InventoryItem rows are the only source
 * of sellable availability on catalog surfaces; legacy attribute stock hints
 * are inert; opening stock initializes inventory exactly once through the
 * inventory domain; untracked variants are never purchasable; zero stock is
 * represented consistently; concurrent claims cannot oversell.
 */
describe('Inventory-authoritative availability E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const productPublished = ulid();
  const legacyHintVariant = ulid();
  const trackedVariant = ulid();
  const zeroVariant = ulid();
  const notSellableVariant = ulid();
  const raceVariant = ulid();
  const raceInventory = ulid();

  const ownerIdentity = ulid();
  const catalogOnlyIdentity = ulid();
  const ownerAccount = ulid();
  const catalogOnlyAccount = ulid();

  let ownerToken: string;
  let catalogOnlyToken: string;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }

    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();
    await seedFixtures(privileged);

    const tokens = new TokenService();
    ownerToken = await tokens.generateAccessToken({
      identityId: ownerIdentity,
      accountId: ownerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    catalogOnlyToken = await tokens.generateAccessToken({
      identityId: catalogOnlyIdentity,
      accountId: catalogOnlyAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
  });

  async function seedFixtures(db: PrismaClient): Promise<void> {
    await db.$executeRawUnsafe(`
      INSERT INTO "ProductStatus" (code, label, description, "isPublic", "isOrderable", "sortOrder", "createdAt", "updatedAt") VALUES
        ('draft', 'Draft', 'Not public', false, false, 1, now(), now()),
        ('published', 'Published', 'Public and orderable', true, true, 2, now(), now()),
        ('inactive', 'Inactive', 'Withdrawn', false, false, 3, now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Availability Tenant A', 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${ownerIdentity}, ${`availability-owner-${tenantA}@example.com`}, 'active', now(), now()),
        (${catalogOnlyIdentity}, ${`availability-catalog-${tenantA}@example.com`}, 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${ownerAccount}, ${ownerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${catalogOnlyAccount}, ${catalogOnlyIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;
    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:catalog', 'tenant', 'view', 'View tenant catalog', now(), now()),
        ('act:catalog', 'tenant', 'act', 'Mutate tenant catalog', now(), now()),
        ('view:inventory', 'tenant', 'view', 'View tenant inventory', now(), now()),
        ('act:inventory', 'tenant', 'act', 'Mutate tenant inventory', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('availability_owner', 'tenant', 'Availability Owner', 'fixture', now(), now()),
        ('availability_catalog_only', 'tenant', 'Availability Catalog Only', 'fixture', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'availability_owner', 'view:catalog', 'tenant', 'fixture'),
        (${ulid()}, 'availability_owner', 'act:catalog', 'tenant', 'fixture'),
        (${ulid()}, 'availability_owner', 'view:inventory', 'tenant', 'fixture'),
        (${ulid()}, 'availability_owner', 'act:inventory', 'tenant', 'fixture'),
        (${ulid()}, 'availability_catalog_only', 'view:catalog', 'tenant', 'fixture'),
        (${ulid()}, 'availability_catalog_only', 'act:catalog', 'tenant', 'fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${ownerAccount}, 'availability_owner', ${ownerAccount}, 'fixture', now()),
        (${ulid()}, ${catalogOnlyAccount}, 'availability_catalog_only', ${ownerAccount}, 'fixture', now())`;

    await db.$executeRaw`
      INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES
        (${productPublished}, ${tenantA}, ${`availability-pub-${tenantA}`}, 'Availability Published', 'published', 'availability product', now(), now())`;
    // Legacy hint fixtures: attributes carry a stock hint that must never surface.
    await db.$executeRaw`
      INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, attributes, "createdAt", "updatedAt") VALUES
        (${legacyHintVariant}, ${productPublished}, ${tenantA}, 'AVAIL-LEGACY-001', 'Legacy hint untracked', ${JSON.stringify({ price: '100', stock: '99' })}::jsonb, now(), now()),
        (${trackedVariant}, ${productPublished}, ${tenantA}, 'AVAIL-TRACKED-001', 'Hint conflicts inventory', ${JSON.stringify({ price: '100', stock: '99' })}::jsonb, now(), now()),
        (${zeroVariant}, ${productPublished}, ${tenantA}, 'AVAIL-ZERO-001', 'Zero stock', ${JSON.stringify({ price: '100' })}::jsonb, now(), now()),
        (${notSellableVariant}, ${productPublished}, ${tenantA}, 'AVAIL-NOTSELL-001', 'Not sellable', ${JSON.stringify({ price: '100' })}::jsonb, now(), now()),
        (${raceVariant}, ${productPublished}, ${tenantA}, 'AVAIL-RACE-001', 'Race target', ${JSON.stringify({ price: '100' })}::jsonb, now(), now())`;
    await db.$executeRaw`
      INSERT INTO inventory_items (id, tenant_id, catalog_variant_id, on_hand_quantity, reserved_quantity, allocated_quantity, is_active, is_sellable, created_at, updated_at) VALUES
        (${ulid()}, ${tenantA}, ${trackedVariant}, 4, 0, 0, true, true, now(), now()),
        (${ulid()}, ${tenantA}, ${zeroVariant}, 0, 0, 0, true, true, now(), now()),
        (${ulid()}, ${tenantA}, ${notSellableVariant}, 7, 0, 0, true, false, now(), now()),
        (${raceInventory}, ${tenantA}, ${raceVariant}, 1, 0, 0, true, true, now(), now())`;
  }

  function availabilityOf(body: any, variantId: string) {
    const variants = body.variants ?? body.data ?? [];
    const variant = variants.find((entry: { id: string }) => entry.id === variantId);
    return variant?.availability;
  }

  it('never surfaces legacy attribute stock hints: untracked rows read as untracked', async () => {
    const tenantRead = await request(server)
      .get(`/catalog/products/${productPublished}`)
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(availabilityOf(tenantRead.body, legacyHintVariant)).toEqual({
      tracked: false,
      sellable: false,
      quantity: null,
    });
  });

  it('inventory truth wins over a conflicting legacy hint', async () => {
    const response = await request(server)
      .get(`/catalog/products/${productPublished}`)
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    // Hint claims 99; operational inventory holds 4. The projection must be 4.
    expect(availabilityOf(response.body, trackedVariant)).toEqual({
      tracked: true,
      sellable: true,
      quantity: 4,
    });
  });

  it('represents zero stock and non-sellable tracking consistently', async () => {
    const response = await request(server)
      .get(`/catalog/products/${productPublished}`)
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(availabilityOf(response.body, zeroVariant)).toEqual({
      tracked: true,
      sellable: true,
      quantity: 0,
    });
    expect(availabilityOf(response.body, notSellableVariant)).toEqual({
      tracked: true,
      sellable: false,
      quantity: 7,
    });
  });

  it('public anonymous reads observe the same inventory truth', async () => {
    const response = await request(server).get(`/catalog/products/${productPublished}`).expect(200);
    expect(availabilityOf(response.body, legacyHintVariant)).toEqual({
      tracked: false,
      sellable: false,
      quantity: null,
    });
    expect(availabilityOf(response.body, trackedVariant)).toEqual({
      tracked: true,
      sellable: true,
      quantity: 4,
    });
    const list = await request(server).get('/catalog/products?limit=100').expect(200);
    const row = list.body.products.find((p: { id: string }) => p.id === productPublished);
    const listed = row?.variants?.find((v: { id: string }) => v.id === trackedVariant);
    expect(listed?.availability).toEqual({ tracked: true, sellable: true, quantity: 4 });
  });

  it('variant list reads project the same availability', async () => {
    const response = await request(server)
      .get(`/catalog/products/${productPublished}/variants`)
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(availabilityOf(response.body, trackedVariant)).toEqual({
      tracked: true,
      sellable: true,
      quantity: 4,
    });
    expect(availabilityOf(response.body, legacyHintVariant)).toEqual({
      tracked: false,
      sellable: false,
      quantity: null,
    });
  });

  it('opening stock initializes operational inventory exactly once through the inventory domain', async () => {
    const response = await request(server)
      .post('/catalog/products')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Opening stock product',
        reason: 'availability regression fixture creation',
        initialVariant: {
          name: 'Standard',
          sku: `AVAIL-OPEN-${ulid().slice(-8)}`,
          price: 42,
          openingStock: 5,
        },
      })
      .expect(201);

    expect(response.body.inventoryInitialization).toMatchObject({ initialized: true });
    const variant = response.body.product.variants[0];
    expect(variant.availability).toEqual({ tracked: true, sellable: true, quantity: 5 });
    // Stock must never be written as a catalog attribute.
    expect(variant.attributes?.stock).toBeUndefined();

    const inventory = await privileged.inventoryItem.findFirst({
      where: { tenantId: tenantA, catalogVariantId: variant.id },
    });
    expect(inventory).toMatchObject({ onHandQuantity: 5, isSellable: true, isActive: true });

    const movement = await privileged.stockMovement.findFirst({
      where: { inventoryId: inventory!.id },
    });
    expect(movement).toMatchObject({
      movementType: 'increase',
      quantity: 5,
      reasonCode: 'opening',
    });

    // Exactly-once: a second initialization against the same variant conflicts.
    await request(server)
      .post('/inventory/initialize')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        catalogVariantId: variant.id,
        openingQuantity: 1,
        isSellable: true,
        reason: 'duplicate initialization must conflict',
        referenceId: variant.id,
        metadata: { initiatedBy: 'regression', reasonCode: 'opening' },
      })
      .expect(409);
  });

  it('explicit zero opening stock initializes a tracked zero-quantity row', async () => {
    const response = await request(server)
      .post('/catalog/products')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Zero opening stock product',
        reason: 'availability regression fixture creation',
        initialVariant: {
          name: 'Standard',
          sku: `AVAIL-ZEROOPEN-${ulid().slice(-8)}`,
          price: 42,
          openingStock: 0,
        },
      })
      .expect(201);
    expect(response.body.inventoryInitialization).toMatchObject({ initialized: true });
    expect(response.body.product.variants[0].availability).toEqual({
      tracked: true,
      sellable: true,
      quantity: 0,
    });
  });

  it('missing opening stock leaves the variant untracked', async () => {
    const response = await request(server)
      .post('/catalog/products')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Untracked creation product',
        reason: 'availability regression fixture creation',
        initialVariant: {
          name: 'Standard',
          sku: `AVAIL-NOSTOCK-${ulid().slice(-8)}`,
          price: 42,
        },
      })
      .expect(201);
    expect(response.body.inventoryInitialization).toBeUndefined();
    expect(response.body.product.variants[0].availability).toEqual({
      tracked: false,
      sellable: false,
      quantity: null,
    });
    const inventory = await privileged.inventoryItem.findFirst({
      where: { tenantId: tenantA, catalogVariantId: response.body.product.variants[0].id },
    });
    expect(inventory).toBeNull();
  });

  it('catalog actors without act:inventory can create drafts but not opening stock', async () => {
    // Draft creation without opening stock succeeds for catalog-only actors.
    const draft = await request(server)
      .post('/catalog/products')
      .set('authorization', `Bearer ${catalogOnlyToken}`)
      .send({
        name: 'Catalog only draft',
        reason: 'availability regression fixture creation',
        initialVariant: {
          name: 'Standard',
          sku: `AVAIL-CATONLY-${ulid().slice(-8)}`,
          price: 42,
        },
      })
      .expect(201);
    expect(draft.body.product.variants[0].availability.tracked).toBe(false);

    // The same actor requesting opening stock is rejected before anything persists.
    const sku = `AVAIL-CATDENY-${ulid().slice(-8)}`;
    const denied = await request(server)
      .post('/catalog/products')
      .set('authorization', `Bearer ${catalogOnlyToken}`)
      .send({
        name: 'Catalog only opening stock attempt',
        reason: 'availability regression fixture creation',
        initialVariant: { name: 'Standard', sku, price: 42, openingStock: 3 },
      })
      .expect(403);
    expect(JSON.stringify(denied.body)).toContain('act:inventory');
    const orphaned = await privileged.variant.findFirst({ where: { sku, tenantId: tenantA } });
    expect(orphaned).toBeNull();
  });

  it('legacy quantity payloads never write a stock attribute', async () => {
    const sku = `AVAIL-LEGACYPAYLOAD-${ulid().slice(-8)}`;
    const response = await request(server)
      .post('/catalog/products')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Legacy quantity payload product',
        reason: 'availability regression fixture creation',
        initialVariant: { name: 'Standard', sku, price: 42, quantity: 17 },
      })
      .expect(201);
    const variant = response.body.product.variants[0];
    expect(variant.attributes?.stock).toBeUndefined();
    expect(variant.availability).toEqual({ tracked: false, sellable: false, quantity: null });
    const persisted = await privileged.variant.findUnique({ where: { id: variant.id } });
    expect((persisted?.attributes as Record<string, unknown>)?.['stock']).toBeUndefined();
  });

  it('concurrent reservations for the last unit cannot both succeed', async () => {
    const reserve = () =>
      request(server)
        .post('/inventory/reserve')
        .set('authorization', `Bearer ${ownerToken}`)
        .send({
          tenantId: tenantA,
          catalogVariantId: raceVariant,
          quantity: 1,
          purpose: 'cart',
          metadata: { initiatedBy: 'regression' },
        });
    const [first, second] = await Promise.all([reserve(), reserve()]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]);

    const after = await privileged.inventoryItem.findUnique({ where: { id: raceInventory } });
    expect(after!.reservedQuantity).toBe(1);

    // The exhausted row now projects zero available everywhere.
    const read = await request(server)
      .get(`/catalog/products/${productPublished}`)
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(availabilityOf(read.body, raceVariant)).toEqual({
      tracked: true,
      sellable: true,
      quantity: 0,
    });
  });

  it('reservation release restores available quantity in the projection', async () => {
    const reservation = await privileged.inventoryReservation.findFirst({
      where: { inventoryId: raceInventory, status: 'active' },
    });
    expect(reservation).toBeTruthy();
    await request(server)
      .post('/inventory/release')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        reservationId: reservation!.id,
        metadata: { initiatedBy: 'regression', reason: 'manual' },
      })
      .expect(200);

    const read = await request(server)
      .get(`/catalog/products/${productPublished}`)
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(availabilityOf(read.body, raceVariant)).toEqual({
      tracked: true,
      sellable: true,
      quantity: 1,
    });
  });

  it('merchant adjustments move the projected availability immediately', async () => {
    await request(server)
      .post('/inventory/adjust')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        catalogVariantId: trackedVariant,
        adjustment: { adjustmentType: 'increase', quantity: 6, reason: 'restock regression probe' },
        metadata: { initiatedBy: 'regression', reasonCode: 'restock' },
      })
      .expect(200);

    const read = await request(server)
      .get(`/catalog/products/${productPublished}`)
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(availabilityOf(read.body, trackedVariant)).toEqual({
      tracked: true,
      sellable: true,
      quantity: 10,
    });

    await request(server)
      .post('/inventory/adjust')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        catalogVariantId: trackedVariant,
        adjustment: { adjustmentType: 'decrease', quantity: 6, reason: 'restore regression state' },
        metadata: { initiatedBy: 'regression', reasonCode: 'correction' },
      })
      .expect(200);
  });
});
