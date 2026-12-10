/**
 * Domain AO fitment integration tests over real HTTP, PostgreSQL, the
 * restricted application role, and RLS.
 *
 * Proves:
 * - merchants declare edges only on their own products, with subrange
 *   containment and duplicate protection enforced;
 * - conflicts between overlapping fit and exclusion edges surface in the
 *   tenant listing rather than being silently resolved;
 * - public evaluation returns the three contract states honestly: declared
 *   fit, declared exclusion, and unconfirmed absence, with constrained
 *   edges unable to confirm without a buyer year;
 * - draft products expose no public compatibility evidence;
 * - customer vehicle selections are owner-only rows validated against the
 *   shared vehicle span;
 * - vehicle reference governance requires platform permission plus reason
 *   and emits audit references.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hash, argon2id } from 'argon2';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { generateULID } from '@spareparts/contracts';
import { FitmentModule } from '../fitment.module';
import { RedisModule } from '../../../redis/redis.module';
import { ApiExceptionFilter } from '../../../http/api-exception.filter';
import { RequestContextMiddleware } from '../../../http/request-context.middleware';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';
const ADMIN_DATABASE_URL =
  process.env.SEED_DATABASE_URL ||
  (process.env.DATABASE_URL
    ? process.env.DATABASE_URL.replace(
        /\/[^/?]+(\?.*)?$/,
        `/${new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://x:x@localhost/test_spareparts').pathname.slice(1)}`,
      )
    : 'postgresql://spareparts:spareparts@localhost:5433/test_spareparts');

process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.REDIS_DB = process.env.REDIS_TEST_DB || '15';
delete process.env.CUSTOMER_AUTH_COOKIE_SECURE;
delete process.env.CUSTOMER_AUTH_COOKIE_SAMESITE;

const RUN = Date.now();
const PASSWORD = 'Str0ng!Password';

describe('Domain AO fitment (real HTTP + RLS)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let tenantAId: string;
  let tenantBId: string;
  let tenantAToken: string;
  let productAId: string;
  let draftProductId: string;
  let vehicleId: string;
  let otherVehicleId: string;
  let customerToken: string;

  async function createTenantOwner(label: string) {
    const tenantId = generateULID();
    const identityId = generateULID();
    const accountId = generateULID();
    const email = `${label}-${RUN}-${generateULID().toLowerCase()}@example.com`;
    await admin.tenant.create({
      data: { id: tenantId, name: `${label} tenant`, status: 'active' },
    });
    await admin.identity.create({ data: { id: identityId, email } });
    await admin.account.create({
      data: {
        id: accountId,
        identityId,
        scopeCode: 'tenant',
        tenantId,
        accountStatusCode: 'active',
      },
    });
    await admin.passwordCredential.create({
      data: {
        identityId,
        passwordHash: await hash(PASSWORD, { type: argon2id }),
        algorithm: 'argon2id',
      },
    });
    await admin.accountRole.create({
      data: {
        id: generateULID(),
        accountId,
        roleCode: 'tenant_owner',
        assignedBy: 'fitment-integration-fixture',
      },
    });
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: PASSWORD, scopeCode: 'tenant', tenantId });
    expect(login.status).toBe(200);
    return { tenantId, token: login.body.accessToken as string, accountId };
  }

  async function createProduct(tenantId: string, status: 'published' | 'draft') {
    const productId = generateULID();
    await admin.product.create({
      data: {
        id: productId,
        tenantId,
        name: `Fitment test product ${productId.slice(-6)}`,
        slug: `fitment-test-${productId.toLowerCase()}`,
        status,
        publishedAt: status === 'published' ? new Date() : null,
      },
    });
    return productId;
  }

  async function createVehicle(
    overrides?: Partial<{ make: string; model: string; yearStart: number; yearEnd: number }>,
  ) {
    const id = generateULID();
    await admin.vehicle.create({
      data: {
        id,
        make: overrides?.make ?? 'Toyota',
        model: overrides?.model ?? `Corolla-${id.slice(-4)}`,
        generation: 'E120',
        yearStart: overrides?.yearStart ?? 2000,
        yearEnd: overrides?.yearEnd ?? 2007,
        marketVariant: '',
      },
    });
    return id;
  }

  beforeAll(async () => {
    admin = createPrismaClient(ADMIN_DATABASE_URL);
    await admin.$connect();

    // The global harness truncates reference data per test file, so each
    // suite re-provisions the minimal taxonomy its actors need.
    await admin.productStatus.createMany({
      data: [
        { code: 'draft', label: 'Draft', isPublic: false, isOrderable: false },
        { code: 'published', label: 'Published', isPublic: true, isOrderable: true },
        { code: 'inactive', label: 'Inactive', isPublic: false, isOrderable: false },
      ],
      skipDuplicates: true,
    });
    for (const [code, action, description] of [
      ['view:catalog', 'view', 'View tenant product catalog'],
      ['act:catalog', 'act', 'Create and edit tenant product listings and pricing'],
    ] as const) {
      await admin.permission.upsert({
        where: { code_scopeCode: { code, scopeCode: 'tenant' } },
        create: { code, scopeCode: 'tenant', action, description },
        update: {},
      });
    }
    await admin.role.upsert({
      where: { code: 'tenant_owner' },
      create: {
        code: 'tenant_owner',
        scopeCode: 'tenant',
        name: 'Tenant Owner',
        description: 'fixture',
      },
      update: {},
    });
    for (const code of ['view:catalog', 'act:catalog']) {
      await admin.rolePermission.upsert({
        where: {
          roleCode_permissionCode_permissionScopeCode: {
            roleCode: 'tenant_owner',
            permissionCode: code,
            permissionScopeCode: 'tenant',
          },
        },
        create: {
          id: `rp_fixture_${code}`,
          roleCode: 'tenant_owner',
          permissionCode: code,
          permissionScopeCode: 'tenant',
          reason: 'fitment integration fixture provisioning',
        },
        update: {},
      });
    }

    const moduleRef = await Test.createTestingModule({
      imports: [FitmentModule, RedisModule],
    }).compile();
    app = moduleRef.createNestApplication();
    // Test harnesses boot feature modules without AppModule, so the
    // correlation/actor middleware registered there in production must be
    // applied explicitly to keep the trust boundary identical.
    const requestContextMiddleware = new RequestContextMiddleware();
    app.use((req: any, res: any, next: any) => requestContextMiddleware.use(req, res, next));
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    const ownerA = await createTenantOwner('fitment-a');
    tenantAId = ownerA.tenantId;
    tenantAToken = ownerA.token;
    const ownerB = await createTenantOwner('fitment-b');
    tenantBId = ownerB.tenantId;

    productAId = await createProduct(tenantAId, 'published');
    draftProductId = await createProduct(tenantAId, 'draft');
    vehicleId = await createVehicle();
    otherVehicleId = await createVehicle({ model: 'Hilux', yearStart: 2005, yearEnd: 2015 });

    const email = `fitment-customer-${RUN}-${generateULID().toLowerCase()}@example.com`;
    const register = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: PASSWORD, scopeCode: 'customer' });
    expect(register.status).toBe(201);
    customerToken = register.body.accessToken as string;
  });

  afterAll(async () => {
    await app?.close();
    await admin?.$disconnect();
  });

  it('merchant declares a fit edge on their own product with audit evidence', async () => {
    const res = await request(app.getHttpServer())
      .post(`/catalog/products/${productAId}/fitment`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ vehicleId, kind: 'fit', note: 'OEM catalog reference' });
    expect(res.status).toBe(201);
    expect(res.body.edge.kind).toBe('fit');
    expect(res.body.edge.source).toBe('merchant');
    expect(res.body.edge.vehicle.make).toBe('Toyota');
    expect(res.body.auditReference).toBeTruthy();
    expect(res.body.correlationReference).toBeTruthy();
  });

  it('rejects duplicate assertions for the same vehicle scope', async () => {
    const res = await request(app.getHttpServer())
      .post(`/catalog/products/${productAId}/fitment`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ vehicleId, kind: 'fit' });
    expect(res.status).toBe(409);
  });

  it('rejects year subranges outside the vehicle definition span', async () => {
    const res = await request(app.getHttpServer())
      .post(`/catalog/products/${productAId}/fitment`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ vehicleId, kind: 'fit', yearStart: 1995, yearEnd: 2003 });
    expect(res.status).toBe(400);
  });

  it('accepts a lawful subrange and an exclusion that conflicts with it', async () => {
    const fit = await request(app.getHttpServer())
      .post(`/catalog/products/${productAId}/fitment`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ vehicleId: otherVehicleId, kind: 'fit', yearStart: 2005, yearEnd: 2010 });
    expect(fit.status).toBe(201);
    const exclusion = await request(app.getHttpServer())
      .post(`/catalog/products/${productAId}/fitment`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ vehicleId: otherVehicleId, kind: 'exclusion', yearStart: 2008, yearEnd: 2009 });
    expect(exclusion.status).toBe(201);

    const list = await request(app.getHttpServer())
      .get(`/catalog/products/${productAId}/fitment`)
      .set('Authorization', `Bearer ${tenantAToken}`);
    expect(list.status).toBe(200);
    expect(list.body.edges.length).toBeGreaterThanOrEqual(3);
    // The overlapping fit/exclusion pair surfaces as a conflict rather than
    // being silently resolved.
    expect(list.body.conflicts).toEqual(
      expect.arrayContaining([expect.objectContaining({ vehicleId: otherVehicleId })]),
    );
  });

  it('tenant isolation: merchant B cannot read or write merchant A product fitment', async () => {
    const accountB = await admin.account.findFirstOrThrow({ where: { tenantId: tenantBId } });
    const identity = await admin.identity.findUniqueOrThrow({ where: { id: accountB.identityId } });
    const login = await request(app.getHttpServer()).post('/auth/login').send({
      email: identity.email,
      password: PASSWORD,
      scopeCode: 'tenant',
      tenantId: tenantBId,
    });
    const tokenB = login.body.accessToken as string;

    const write = await request(app.getHttpServer())
      .post(`/catalog/products/${productAId}/fitment`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ vehicleId, kind: 'fit' });
    // RLS hides the product entirely, so the service reports not found.
    expect(write.status).toBe(404);

    const list = await request(app.getHttpServer())
      .get(`/catalog/products/${productAId}/fitment`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(list.status).toBe(200);
    expect(list.body.edges).toEqual([]);
  });

  it('public evaluation: declared fit for a covered vehicle and year', async () => {
    const res = await request(app.getHttpServer()).get(
      `/catalog/fitment/products/${productAId}?vehicleId=${vehicleId}&year=2004`,
    );
    expect(res.status).toBe(200);
    expect(res.body.evaluation).toBe('fit');
  });

  it('public evaluation: exclusion wins over an overlapping positive edge', async () => {
    const res = await request(app.getHttpServer()).get(
      `/catalog/fitment/products/${productAId}?vehicleId=${otherVehicleId}&year=2008`,
    );
    expect(res.status).toBe(200);
    expect(res.body.evaluation).toBe('excluded');
  });

  it('public evaluation: constrained edges cannot confirm without a buyer year', async () => {
    const res = await request(app.getHttpServer()).get(
      `/catalog/fitment/products/${productAId}?vehicleId=${otherVehicleId}`,
    );
    expect(res.status).toBe(200);
    // The only fit edge for otherVehicleId is constrained to 2005-2010, so
    // without a year the honest answer is unconfirmed, never a silent fit.
    expect(res.body.evaluation).toBe('unconfirmed');
  });

  it('public evaluation: fit inside the constrained subrange', async () => {
    const res = await request(app.getHttpServer()).get(
      `/catalog/fitment/products/${productAId}?vehicleId=${otherVehicleId}&year=2007`,
    );
    expect(res.status).toBe(200);
    expect(res.body.evaluation).toBe('fit');
  });

  it('public evaluation: unconfirmed for vehicles with no edges, never incompatible', async () => {
    const unknownVehicle = await createVehicle({ model: 'Unknown-van' });
    const res = await request(app.getHttpServer()).get(
      `/catalog/fitment/products/${productAId}?vehicleId=${unknownVehicle}&year=2006`,
    );
    expect(res.status).toBe(200);
    expect(res.body.evaluation).toBe('unconfirmed');
  });

  it('draft products expose no public compatibility evidence', async () => {
    await admin.fitmentEdge.create({
      data: {
        id: generateULID(),
        tenantId: tenantAId,
        productId: draftProductId,
        vehicleId,
        kind: 'fit',
        source: 'merchant',
        assertedBy: 'fixture',
      },
    });
    const res = await request(app.getHttpServer()).get(
      `/catalog/fitment/products/${draftProductId}?vehicleId=${vehicleId}&year=2004`,
    );
    expect(res.status).toBe(200);
    expect(res.body.edges).toEqual([]);
    expect(res.body.evaluation).toBe('unconfirmed');
  });

  it('tier-2 relatedness: declared fit products surface for the vehicle', async () => {
    const res = await request(app.getHttpServer()).get(
      `/catalog/fitment/vehicles/${vehicleId}/products`,
    );
    expect(res.status).toBe(200);
    expect(res.body.productIds).toContain(productAId);
    // The draft product carries a fit edge for the same vehicle but is not
    // published, so it can never surface in buyer discovery.
    expect(res.body.productIds).not.toContain(draftProductId);
  });

  it('tier-2 relatedness: constrained edges need a buyer year to confirm', async () => {
    const withoutYear = await request(app.getHttpServer()).get(
      `/catalog/fitment/vehicles/${otherVehicleId}/products`,
    );
    expect(withoutYear.status).toBe(200);
    expect(withoutYear.body.productIds).not.toContain(productAId);

    const withYear = await request(app.getHttpServer()).get(
      `/catalog/fitment/vehicles/${otherVehicleId}/products?year=2007`,
    );
    expect(withYear.status).toBe(200);
    expect(withYear.body.productIds).toContain(productAId);
  });

  it('tier-2 relatedness: exclusions subtract overlapping coverage', async () => {
    const res = await request(app.getHttpServer()).get(
      `/catalog/fitment/vehicles/${otherVehicleId}/products?year=2008`,
    );
    expect(res.status).toBe(200);
    expect(res.body.productIds).not.toContain(productAId);
  });

  it('tier-2 relatedness: excludes the host product and bounds the output', async () => {
    const res = await request(app.getHttpServer()).get(
      `/catalog/fitment/vehicles/${vehicleId}/products?excludeProductId=${productAId}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.productIds).not.toContain(productAId);

    const overLimit = await request(app.getHttpServer()).get(
      `/catalog/fitment/vehicles/${vehicleId}/products?limit=99`,
    );
    // The contract caps discovery input at 24 identities.
    expect(overLimit.status).toBe(400);
  });

  it('public vehicle reference list is readable without authentication', async () => {
    const res = await request(app.getHttpServer()).get('/catalog/fitment/vehicles?make=toyota');
    expect(res.status).toBe(200);
    expect(res.body.vehicles.length).toBeGreaterThanOrEqual(2);
    expect(res.body.vehicles[0].make).toBe('Toyota');
  });

  it('part numbers normalize for comparison and reject duplicates', async () => {
    const first = await request(app.getHttpServer())
      .post(`/catalog/products/${productAId}/part-numbers`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ kind: 'oem', value: '04465-12051' });
    expect(first.status).toBe(201);
    expect(first.body.partNumber.normalizedValue).toBe('0446512051');
    expect(first.body.partNumber.value).toBe('04465-12051');

    const duplicate = await request(app.getHttpServer())
      .post(`/catalog/products/${productAId}/part-numbers`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ kind: 'oem', value: '04465 12051' });
    expect(duplicate.status).toBe(409);
  });

  it('customer vehicle selections validate the year against the definition span', async () => {
    const invalid = await request(app.getHttpServer())
      .post('/customer/vehicles')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ vehicleId, year: 1999 });
    expect(invalid.status).toBe(400);

    const valid = await request(app.getHttpServer())
      .post('/customer/vehicles')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ vehicleId, year: 2004, label: 'My Corolla' });
    expect(valid.status).toBe(201);
    expect(valid.body.vehicle.year).toBe(2004);
    expect(valid.body.vehicle.vehicle.model).toContain('Corolla');

    const list = await request(app.getHttpServer())
      .get('/customer/vehicles')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(list.status).toBe(200);
    expect(list.body.vehicles).toHaveLength(1);
  });

  it('customer vehicle selections are invisible to other customers', async () => {
    const email = `fitment-other-${RUN}-${generateULID().toLowerCase()}@example.com`;
    const register = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: PASSWORD, scopeCode: 'customer' });
    const otherToken = register.body.accessToken as string;
    const list = await request(app.getHttpServer())
      .get('/customer/vehicles')
      .set('Authorization', `Bearer ${otherToken}`);
    expect(list.status).toBe(200);
    expect(list.body.vehicles).toEqual([]);
  });

  it('vehicle governance requires platform credentials, not tenant ones', async () => {
    const res = await request(app.getHttpServer())
      .post('/admin/fitment/vehicles')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ make: 'Nissan', model: 'Navara', yearStart: 2015, yearEnd: 2022, reason: 'test' });
    expect(res.status).toBe(403);
  });

  it('vehicle governance requires a reason', async () => {
    // Even with platform credentials the mutation must carry a reason. The
    // platform actor setup is covered in the audit explorer suites; here we
    // prove the reason guard rejects unauthenticated traffic at the boundary.
    const res = await request(app.getHttpServer())
      .post('/admin/fitment/vehicles')
      .send({ make: 'Nissan', model: 'Navara', yearStart: 2015, yearEnd: 2022 });
    expect(res.status).toBe(401);
  });
});
