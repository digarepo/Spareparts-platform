import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { createHmac } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';
import { PasswordService } from '../src/infrastructure/password.service';
import { base32Decode } from '../src/infrastructure/totp';

/**
 * COD collection boundary e2e: permission matrix (view/record/reverse split),
 * step-up authentication, payment-method integrity, shipped-only collection
 * eligibility, completion gating, post-completion reversal exception state,
 * immutability, isolation and concurrency.
 */
describe('Order collections API boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const customerA = ulid();
  const customerB = ulid();
  const managerIdentity = ulid();
  const recorderIdentity = ulid();
  const viewerIdentity = ulid();
  const managerAccount = ulid();
  const recorderAccount = ulid();
  const viewerAccount = ulid();

  const codShippedOrder = ulid();
  const codShippedOrder2 = ulid();
  const codConfirmedOrder = ulid();
  const codPendingOrder = ulid();
  const codLifecycleOrder = ulid();
  const onlineOrder = ulid();
  const paidOrder = ulid();
  const legacyOrder = ulid();
  const tenantBOrder = ulid();
  const codFailedOrder = ulid();
  const codInProgressOrder = ulid();
  const variantA = ulid();

  const MANAGER_PASSWORD = 'S3cure!Pass';
  const MANAGER_TOTP_SECRET = 'JBSWY3DPEHPK3PXP'; // 'Hello!' base32, deterministic fixture

  let managerToken: string;
  let recorderToken: string;
  let viewerToken: string;
  let customerToken: string;

  const COD_METADATA = JSON.stringify({ paymentMethodId: 'cash_on_delivery' });
  const ONLINE_METADATA = JSON.stringify({ paymentMethodId: 'mobile_money' });

  /** RFC 6238 TOTP for the fixture secret (mirrors infrastructure/totp.ts). */
  function totpCode(secret: string, at: Date = new Date()): string {
    const step = Math.floor(at.getTime() / 1000 / 30);
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64BE(BigInt(step));
    const digest = createHmac('sha1', base32Decode(secret)).update(buffer).digest();
    const offset = digest[digest.length - 1]! & 0x0f;
    const code =
      ((digest[offset]! & 0x7f) << 24) |
      (digest[offset + 1]! << 16) |
      (digest[offset + 2]! << 8) |
      digest[offset + 3]!;
    return String(code % 1_000_000).padStart(6, '0');
  }

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl)
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();
    await seedFixtures(privileged);

    const tokens = new TokenService();
    managerToken = await tokens.generateAccessToken({
      identityId: managerIdentity,
      accountId: managerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    recorderToken = await tokens.generateAccessToken({
      identityId: recorderIdentity,
      accountId: recorderAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    viewerToken = await tokens.generateAccessToken({
      identityId: viewerIdentity,
      accountId: viewerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    customerToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: customerA,
      scope: 'customer',
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
  });

  async function seedFixtures(db: PrismaClient): Promise<void> {
    await db.$executeRawUnsafe(`
      INSERT INTO "OrderStatus" (code, label, description, "isModifiable", "isTerminal", "allowsAddressUpdates", "sortOrder", "createdAt", "updatedAt") VALUES
        ('pending', 'Pending', 'Awaiting confirmation', true, false, true, 1, now(), now()),
        ('confirmed', 'Confirmed', 'Accepted by tenant', true, false, false, 2, now(), now()),
        ('in_progress', 'In progress', 'Being prepared', true, false, false, 3, now(), now()),
        ('shipped', 'Shipped', 'Handed to delivery', false, false, false, 4, now(), now()),
        ('completed', 'Completed', 'Complete', false, true, false, 5, now(), now()),
        ('cancelled', 'Cancelled', 'Cancelled', false, true, false, 6, now(), now()),
        ('failed', 'Failed', 'Failed', true, false, false, 7, now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Collections Boundary A', 'active', now(), now()),
        (${tenantB}, 'Collections Boundary B', 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${managerIdentity}, ${`collections-manager-${tenantA}@example.com`}, 'active', now(), now()),
        (${recorderIdentity}, ${`collections-recorder-${tenantA}@example.com`}, 'active', now(), now()),
        (${viewerIdentity}, ${`collections-viewer-${tenantA}@example.com`}, 'active', now(), now())`;
    // Real credential + enabled MFA enrollment so step-up authentication is
    // exercised against the genuine verification path.
    const managerHash = (await new PasswordService().hashPassword(MANAGER_PASSWORD)).hash;
    await db.$executeRaw`
      INSERT INTO "PasswordCredential" ("identityId", "passwordHash", algorithm, "must_change", "createdAt", "updatedAt") VALUES
        (${managerIdentity}, ${managerHash}, 'argon2id', false, now(), now())`;
    await db.$executeRaw`
      INSERT INTO mfa_enrollments (id, identity_id, secret, status, enrolled_at, confirmed_at) VALUES
        (${ulid()}, ${managerIdentity}, ${MANAGER_TOTP_SECRET}, 'enabled', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAccount}, ${managerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${recorderAccount}, ${recorderIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${viewerAccount}, ${viewerIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;
    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:orders', 'tenant', 'view', 'View tenant orders', now(), now()),
        ('act:orders', 'tenant', 'act', 'Perform tenant order actions', now(), now()),
        ('view:collections', 'tenant', 'view', 'View COD collection records', now(), now()),
        ('act:collections', 'tenant', 'act', 'Record COD collections', now(), now()),
        ('act:reverse-collections', 'tenant', 'act', 'Reverse COD collections', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_collection_manager', 'tenant', 'Collection Manager', 'View+record+reverse fixture role', now(), now()),
        ('tenant_collection_recorder', 'tenant', 'Collection Recorder', 'View+record fixture role', now(), now()),
        ('tenant_collection_viewer', 'tenant', 'Collection Viewer', 'View-only fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_collection_manager', 'view:orders', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_manager', 'act:orders', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_manager', 'view:collections', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_manager', 'act:collections', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_manager', 'act:reverse-collections', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_recorder', 'view:collections', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_recorder', 'act:collections', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_viewer', 'view:collections', 'tenant', 'collections fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${managerAccount}, 'tenant_collection_manager', ${managerAccount}, 'collections fixture', now()),
        (${ulid()}, ${recorderAccount}, 'tenant_collection_recorder', ${managerAccount}, 'collections fixture', now()),
        (${ulid()}, ${viewerAccount}, 'tenant_collection_viewer', ${managerAccount}, 'collections fixture', now())`;

    const address = JSON.stringify({
      street: '1 Collection Road',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      country: 'ET',
    });
    await db.$executeRaw`
      INSERT INTO orders (id, customer_id, tenant_id, status, currency, subtotal_amount, tax_amount, shipping_amount, total_amount, shipping_address, billing_address, total_items, metadata, created_at, updated_at) VALUES
        (${codShippedOrder}, ${customerA}, ${tenantA}, 'shipped', 'ETB', '200.00', '30.00', '10.00', '240.00', ${address}::jsonb, ${address}::jsonb, 2, ${COD_METADATA}::jsonb, now(), now()),
        (${codShippedOrder2}, ${customerA}, ${tenantA}, 'shipped', 'ETB', '70.00', '10.50', '0.00', '80.50', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now()),
        (${codConfirmedOrder}, ${customerA}, ${tenantA}, 'confirmed', 'ETB', '50.00', '7.50', '0.00', '57.50', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now()),
        (${codPendingOrder}, ${customerA}, ${tenantA}, 'pending', 'ETB', '50.00', '7.50', '0.00', '57.50', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now()),
        (${codLifecycleOrder}, ${customerA}, ${tenantA}, 'confirmed', 'ETB', '100.00', '15.00', '0.00', '115.00', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now()),
        (${onlineOrder}, ${customerA}, ${tenantA}, 'shipped', 'ETB', '80.00', '12.00', '0.00', '92.00', ${address}::jsonb, ${address}::jsonb, 1, ${ONLINE_METADATA}::jsonb, now(), now()),
        (${paidOrder}, ${customerA}, ${tenantA}, 'shipped', 'ETB', '80.00', '12.00', '0.00', '92.00', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now()),
        (${legacyOrder}, ${customerA}, ${tenantA}, 'shipped', 'ETB', '30.00', '4.50', '0.00', '34.50', ${address}::jsonb, ${address}::jsonb, 1, NULL, now(), now()),
        (${tenantBOrder}, ${customerB}, ${tenantB}, 'shipped', 'ETB', '40.00', '6.00', '0.00', '46.00', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now()),
        (${codFailedOrder}, ${customerA}, ${tenantA}, 'failed', 'ETB', '60.00', '9.00', '0.00', '69.00', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now()),
        (${codInProgressOrder}, ${customerA}, ${tenantA}, 'in_progress', 'ETB', '60.00', '9.00', '0.00', '69.00', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now())`;
    await db.$executeRaw`
      INSERT INTO order_items (id, order_id, customer_id, tenant_id, catalog_variant_id, quantity, unit_price, total_price, product_name, variant_name, created_at) VALUES
        (${ulid()}, ${codShippedOrder}, ${customerA}, ${tenantA}, ${variantA}, 2, '100.00', '200.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${codShippedOrder2}, ${customerA}, ${tenantA}, ${variantA}, 1, '70.00', '70.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${codConfirmedOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '50.00', '50.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${codPendingOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '50.00', '50.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${codLifecycleOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '100.00', '100.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${onlineOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '80.00', '80.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${paidOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '80.00', '80.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${legacyOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '30.00', '30.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${tenantBOrder}, ${customerB}, ${tenantB}, ${ulid()}, 1, '40.00', '40.00', 'Tenant B Part', 'Standard', now()),
        (${ulid()}, ${codFailedOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '60.00', '60.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${codInProgressOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '60.00', '60.00', 'Boundary Brake Kit', 'Standard', now())`;
    // An obligation already settled online can never be collected again.
    await db.$executeRaw`
      INSERT INTO payment_coverage_projections (order_id, tenant_id, customer_id, currency, amount_due_minor, amount_covered_minor, coverage_status, contributing_payment_ids, evaluated_at, created_at, updated_at) VALUES
        (${paidOrder}, ${tenantA}, ${customerA}, 'ETB', 9200, 9200, 'complete', '[]'::jsonb, now(), now(), now())`;
  }

  it('splits view / record / reverse across the approved permission matrix', async () => {
    // view-only: can read, cannot record, cannot reverse
    const read = await request(server)
      .get(`/orders/tenant/orders/${codShippedOrder}/collection`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);
    expect(read.body.collection).toBeNull();
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ collectedAmount: '240.00' })
      .expect(403);
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ reason: 'viewer cannot reverse collections', stepUpPassword: 'x' })
      .expect(403);

    // view+record: can record, still cannot reverse (act:reverse-collections)
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder2}/collection`)
      .set('Authorization', `Bearer ${recorderToken}`)
      .send({ collectedAmount: '80.50', receiptReference: 'RCPT-R1' })
      .expect(201);
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder2}/collection/reverse`)
      .set('Authorization', `Bearer ${recorderToken}`)
      .send({ reason: 'recorder lacks the reversal permission', stepUpPassword: 'x' })
      .expect(403);
  });

  it('rejects premature, pending, non-COD, legacy and settled-order collection', async () => {
    // Premature: confirmed COD order not yet fully shipped.
    await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '57.50' })
      .expect(409);
    await request(server)
      .post(`/orders/tenant/orders/${codPendingOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '57.50' })
      .expect(409);
    // Persisted non-COD method governs the order; it is never cash-collectible.
    await request(server)
      .post(`/orders/tenant/orders/${onlineOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '92.00' })
      .expect(409);
    // Legacy order with no persisted paymentMethodId: not collectible while
    // online providers are enabled (compatibility only applies when the
    // deployment explicitly disables providers).
    await request(server)
      .post(`/orders/tenant/orders/${legacyOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '34.50' })
      .expect(409);
    // Already-settled obligation: complete coverage blocks any collection.
    await request(server)
      .post(`/orders/tenant/orders/${paidOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '92.00' })
      .expect(409);
    // Failed delivery never implies payment: a failed order cannot be
    // recorded as collected while the goods are back with the carrier or
    // merchant.
    await request(server)
      .post(`/orders/tenant/orders/${codFailedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '69.00' })
      .expect(409);
    // Partially prepared orders stay in_progress until the whole obligation
    // is shipped; collection against undelivered goods is rejected.
    await request(server)
      .post(`/orders/tenant/orders/${codInProgressOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '69.00' })
      .expect(409);
  });

  it('rejects mismatched and invalid collection amounts', async () => {
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '100.00' })
      .expect(409);
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '300.00' })
      .expect(409);
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: 'not-a-number' })
      .expect(400);
  });

  it('enforces tenant isolation on collection recording and reads', async () => {
    await request(server)
      .post(`/orders/tenant/orders/${tenantBOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '46.00' })
      .expect(404);
    await request(server)
      .get(`/orders/tenant/orders/${tenantBOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(404);
  });

  it('records a full collection idempotently with audit evidence', async () => {
    const first = await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '240.00', receiptReference: 'RCPT-001' })
      .expect(201);
    expect(first.body.collection.status).toBe('recorded');
    expect(first.body.collection.expectedAmount).toBe('240.00');
    expect(first.body.collection.collectedAmount).toBe('240.00');
    expect(first.body.collection.currency).toBe('ETB');
    expect(first.body.collection.receiptReference).toBe('RCPT-001');
    expect(first.body.collection.recordedBy).toBe(managerAccount);
    expect(first.body.alreadyRecorded).toBe(false);

    const replay = await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '240.00', receiptReference: 'RCPT-DUP' })
      .expect(201);
    expect(replay.body.collection.id).toBe(first.body.collection.id);
    expect(replay.body.alreadyRecorded).toBe(true);

    const rows = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM order_payment_collections
      WHERE order_id = ${codShippedOrder} AND status = 'recorded'`;
    expect(Number(rows[0].count)).toBe(1);

    // Never fabricates provider payment artifacts.
    const payments = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM payments WHERE order_id = ${codShippedOrder}`;
    expect(Number(payments[0].count)).toBe(0);
  });

  it('requires step-up authentication for reversal without oracling factors', async () => {
    // Missing step-up fields fails validation.
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'no credentials supplied at all' })
      .expect(400);
    // Wrong password (correct TOTP) is rejected uniformly.
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        reason: 'wrong password must not reverse',
        stepUpPassword: 'WrongPass!999',
        stepUpMfaCode: totpCode(MANAGER_TOTP_SECRET),
      })
      .expect(403);
    // Correct password, wrong TOTP — also rejected uniformly.
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        reason: 'wrong totp must not reverse',
        stepUpPassword: MANAGER_PASSWORD,
        stepUpMfaCode: '000000',
      })
      .expect(403);
    // Correct password + correct fresh TOTP succeeds.
    const reversed = await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        reason: 'Collection was keyed on the wrong order; cash was never received',
        stepUpPassword: MANAGER_PASSWORD,
        stepUpMfaCode: totpCode(MANAGER_TOTP_SECRET),
      })
      .expect(201);
    expect(reversed.body.collection.status).toBe('reversed');
    expect(reversed.body.collection.reversalReason).toContain('wrong order');
    expect(reversed.body.collection.reversedBy).toBe(managerAccount);

    // Second reversal has no active collection.
    await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        reason: 'double reversal must fail on inactive record',
        stepUpPassword: MANAGER_PASSWORD,
        stepUpMfaCode: totpCode(MANAGER_TOTP_SECRET),
      })
      .expect(409);
  });

  it('preserves original evidence and rejects mutation of recorded facts', async () => {
    // Evidence is preserved, never deleted or rewritten.
    const rows = await privileged.$queryRaw<{ status: string }[]>`
      SELECT status FROM order_payment_collections WHERE order_id = ${codShippedOrder}`;
    expect(rows.map((row) => row.status)).toEqual(['reversed']);

    // Database triggers reject any mutation of recorded evidence fields.
    await expect(
      privileged.$executeRaw`
        UPDATE order_payment_collections SET collected_amount_minor = 1 WHERE order_id = ${codShippedOrder}`,
    ).rejects.toThrow();
    await expect(
      privileged.$executeRaw`
        UPDATE order_payment_collections SET status = 'recorded' WHERE order_id = ${codShippedOrder}`,
    ).rejects.toThrow();
    await expect(
      privileged.$executeRaw`
        DELETE FROM order_payment_collections WHERE order_id = ${codShippedOrder}`,
    ).rejects.toThrow();
  });

  it('permits re-recording after a governed reversal', async () => {
    const recorded = await request(server)
      .post(`/orders/tenant/orders/${codShippedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '240.00', receiptReference: 'RCPT-RE-1' })
      .expect(201);
    expect(recorded.body.collection.status).toBe('recorded');

    const rows = await privileged.$queryRaw<{ status: string }[]>`
      SELECT status FROM order_payment_collections
      WHERE order_id = ${codShippedOrder} ORDER BY created_at`;
    expect(rows.map((row) => row.status)).toEqual(['reversed', 'recorded']);
  });

  it('blocks COD completion until collection is recorded, then allows it', async () => {
    await request(server)
      .patch(`/orders/tenant/orders/${codLifecycleOrder}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'in_progress', reason: 'Preparing the order' })
      .expect(200);
    await request(server)
      .patch(`/orders/tenant/orders/${codLifecycleOrder}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'shipped', reason: 'Handed to customer delivery' })
      .expect(200);

    const blocked = await request(server)
      .patch(`/orders/tenant/orders/${codLifecycleOrder}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'completed', reason: 'Delivered' })
      .expect(409);
    expect(String(blocked.body?.error?.message ?? '')).toContain(
      'ORDER_REQUIRES_RECORDED_COLLECTION',
    );

    await request(server)
      .post(`/orders/tenant/orders/${codLifecycleOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '115.00', receiptReference: 'RCPT-LC-1' })
      .expect(201);

    await request(server)
      .patch(`/orders/tenant/orders/${codLifecycleOrder}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'completed', reason: 'Delivered and collected' })
      .expect(200);

    const order = await privileged.order.findUnique({ where: { id: codLifecycleOrder } });
    expect(order?.status).toBe('completed');
  });

  it('reversal after completion flags a financial exception without erasing history', async () => {
    const reversed = await request(server)
      .post(`/orders/tenant/orders/${codLifecycleOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        reason: 'Customer paid by bank transfer instead; cash was never received',
        stepUpPassword: MANAGER_PASSWORD,
        stepUpMfaCode: totpCode(MANAGER_TOTP_SECRET),
      })
      .expect(201);
    expect(reversed.body.collection.status).toBe('reversed');

    // Delivery history is preserved: the order stays completed, but its
    // financial side is flagged as an open exception until re-collected.
    const detail = await request(server)
      .get(`/orders/tenant/orders/${codLifecycleOrder}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(detail.body.status).toBe('completed');
    expect(detail.body.paymentStatus).toBe('collection_reversed');
    expect(detail.body.collection?.status).toBe('reversed');

    // Inventory is untouched by the financial correction: no stock movement
    // rows were created by the reversal.
    const movements = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM stock_movements WHERE tenant_id = ${tenantA}`;
    expect(Number(movements[0].count)).toBe(0);

    // Cash re-recorded after the correction clears the exception.
    await request(server)
      .post(`/orders/tenant/orders/${codLifecycleOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '115.00', receiptReference: 'RCPT-LC-2' })
      .expect(201);
    const cleared = await request(server)
      .get(`/orders/tenant/orders/${codLifecycleOrder}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(cleared.body.paymentStatus).toBe('collected');
  });

  it('exposes collection state to the customer order response', async () => {
    const response = await request(server)
      .get(`/orders/${codShippedOrder}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);
    expect(response.body.collection?.status).toBe('recorded');
    expect(response.body.collection?.collectedAmount).toBe('240.00');
    expect(response.body.collection?.receiptReference).toBe('RCPT-RE-1');
    // Actor internals are stripped from the customer projection.
    expect(response.body.collection?.recordedBy).toBeUndefined();
  });

  it('projects collection state into tenant order summaries', async () => {
    const list = await request(server)
      .get('/orders/tenant/orders?page=1&limit=20')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const codEntry = list.body.orders.find((entry: { id: string }) => entry.id === codShippedOrder);
    expect(codEntry.paymentStatus).toBe('collected');
    const onlineEntry = list.body.orders.find((entry: { id: string }) => entry.id === onlineOrder);
    expect(onlineEntry.paymentStatus).toBe('not_recorded');
  });

  it('serializes racing recordings through the unique active-collection index', async () => {
    const raceOrder = ulid();
    const address = JSON.stringify({
      street: '1 Collection Road',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      country: 'ET',
    });
    await privileged.$executeRaw`
      INSERT INTO orders (id, customer_id, tenant_id, status, currency, subtotal_amount, tax_amount, shipping_amount, total_amount, shipping_address, billing_address, total_items, metadata, created_at, updated_at) VALUES
        (${raceOrder}, ${customerA}, ${tenantA}, 'shipped', 'ETB', '10.00', '1.50', '0.00', '11.50', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO order_items (id, order_id, customer_id, tenant_id, catalog_variant_id, quantity, unit_price, total_price, product_name, variant_name, created_at) VALUES
        (${ulid()}, ${raceOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '10.00', '10.00', 'Boundary Brake Kit', 'Standard', now())`;

    const results = await Promise.all([
      request(server)
        .post(`/orders/tenant/orders/${raceOrder}/collection`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ collectedAmount: '11.50', receiptReference: 'RACE-A' }),
      request(server)
        .post(`/orders/tenant/orders/${raceOrder}/collection`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ collectedAmount: '11.50', receiptReference: 'RACE-B' }),
    ]);
    const ids = results.map((r) => r.body.collection?.id);
    for (const res of results) expect(res.status).toBe(201);
    expect(ids[0]).toBe(ids[1]);

    const rows = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM order_payment_collections
      WHERE order_id = ${raceOrder} AND status = 'recorded'`;
    expect(Number(rows[0].count)).toBe(1);
  });
});
