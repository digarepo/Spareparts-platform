/**
 * Customer profile/address integration tests over the real HTTP, database,
 * restricted application role, and RLS boundary.
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { generateULID } from '@spareparts/contracts';
import { CustomerModule } from '../customer.module';
import { CartsModule } from '../../carts/carts.module';
import { RedisModule } from '../../../redis/redis.module';
import { MailService } from '../../../mail/mail.service';
import { ApiExceptionFilter } from '../../../http/api-exception.filter';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { TokenService } from '../../../infrastructure/token.service';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';
const ADMIN_DATABASE_URL =
  process.env.SEED_DATABASE_URL ||
  (process.env.DATABASE_URL
    ? process.env.DATABASE_URL.replace(
        /\/[^/?]+(\?.*)?$/,
        `/${new URL(TEST_DATABASE_URL).pathname.slice(1)}`,
      )
    : 'postgresql://spareparts:spareparts@localhost:5433/test_spareparts');

process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.REDIS_DB = process.env.REDIS_TEST_DB || '15';
delete process.env.CUSTOMER_AUTH_COOKIE_SECURE;
delete process.env.CUSTOMER_AUTH_COOKIE_SAMESITE;

const RUN = Date.now();
const PASSWORD = 'Str0ng!Password';
const ACCESS_COOKIE = 'spareparts_customer_access';
const REFRESH_COOKIE = 'spareparts_customer_refresh';
const CSRF_COOKIE = 'spareparts_customer_csrf';

const addressInput = {
  label: 'Home',
  recipientName: 'Abebe Bikila',
  recipientPhone: '0911 223 344',
  country: 'ET',
  city: 'Addis Ababa',
  state: 'Addis Ababa',
  subCity: 'Bole',
  woreda: '03',
  street: 'Bole Medhanealem, near the cathedral',
  deliveryNotes: 'Call on arrival',
};

function cookieHeader(parts: Record<string, string | undefined>): string {
  return [
    parts.access ? `${ACCESS_COOKIE}=${parts.access}` : null,
    parts.refresh ? `${REFRESH_COOKIE}=${parts.refresh}` : null,
    parts.csrf ? `${CSRF_COOKIE}=${parts.csrf}` : null,
  ]
    .filter(Boolean)
    .join('; ');
}

function parseCookies(res: request.Response): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  const header = res.headers['set-cookie'];
  for (const entry of Array.isArray(header) ? header : header ? [header] : []) {
    const [pair] = entry.split(';');
    const eq = pair.indexOf('=');
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (name === ACCESS_COOKIE) result.access = value;
    if (name === REFRESH_COOKIE) result.refresh = value;
    if (name === CSRF_COOKIE) result.csrf = value;
  }
  return result;
}

describe('Customer profile and saved addresses (real HTTP + RLS)', () => {
  let app: INestApplication;
  let adminPrisma: PrismaClient;
  let rlsPrisma: PrismaService;
  let tokenService: TokenService;
  let customerA: { token: string; accountId: string; identityId: string };
  let customerB: { token: string; accountId: string; identityId: string };

  async function register(email: string, cookie = false) {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email,
        password: PASSWORD,
        scopeCode: 'customer',
        ...(cookie ? { credentialTransport: 'cookie' } : {}),
      });
    expect(res.status).toBe(201);
    return res;
  }

  beforeAll(async () => {
    adminPrisma = createPrismaClient(ADMIN_DATABASE_URL);
    await adminPrisma.$connect();

    const moduleRef = await Test.createTestingModule({
      imports: [CustomerModule, CartsModule, RedisModule],
    })
      .overrideProvider(MailService)
      .useValue({ send: vi.fn().mockResolvedValue({ status: 'queued', eventId: 'mail-event' }) })
      .compile();

    tokenService = moduleRef.get(TokenService);
    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    tokenService = moduleRef.get(TokenService);

    rlsPrisma = new PrismaService();
    await rlsPrisma.onModuleInit();

    const a = await register(`customer-a-${RUN}@example.com`);
    customerA = {
      token: a.body.accessToken,
      accountId: a.body.user.accountId,
      identityId: a.body.user.identityId,
    };
    const b = await register(`customer-b-${RUN}@example.com`);
    customerB = {
      token: b.body.accessToken,
      accountId: b.body.user.accountId,
      identityId: b.body.user.identityId,
    };
  });

  afterAll(async () => {
    await app?.close();
    await rlsPrisma?.onModuleDestroy();
    await adminPrisma?.$disconnect();
    AuthContextManager.clearContext();
  });

  it('requires a persistent customer identity and rejects guest possession tokens', async () => {
    const guest = await request(app.getHttpServer()).post('/carts/session').send({});
    expect(guest.status).toBe(200);
    expect(guest.body.type).toBe('guest');

    const unauthenticated = await request(app.getHttpServer()).get('/customer/profile');
    expect(unauthenticated.status).toBe(401);

    const asGuest = await request(app.getHttpServer())
      .get('/customer/profile')
      .set('x-cart-session', guest.body.sessionToken);
    expect(asGuest.status).toBe(401);
  });

  it('denies tenant and platform actors even when they present valid non-customer tokens', async () => {
    const platformToken = await tokenService.generateAccessToken({
      identityId: generateULID(),
      accountId: generateULID(),
      scope: 'platform',
    });
    const tenantToken = await tokenService.generateAccessToken({
      identityId: generateULID(),
      accountId: generateULID(),
      scope: 'tenant',
      tenantId: generateULID(),
    });

    for (const token of [platformToken, tenantToken]) {
      const res = await request(app.getHttpServer())
        .get('/customer/profile')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(403);
    }
  });

  it('upserts and reads only the verified customer profile, normalizing phone input', async () => {
    const empty = await request(app.getHttpServer())
      .get('/customer/profile')
      .set('Authorization', `Bearer ${customerA.token}`);
    expect(empty.status).toBe(200);
    expect(empty.body.profile).toBeNull();

    const upserted = await request(app.getHttpServer())
      .put('/customer/profile')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ displayName: 'Abebe Bikila', phone: '0911 223 344' });
    expect(upserted.status).toBe(200);
    expect(upserted.body.profile).toMatchObject({
      accountId: customerA.accountId,
      displayName: 'Abebe Bikila',
      phone: '+251911223344',
      defaultAddressId: null,
    });

    const other = await request(app.getHttpServer())
      .get('/customer/profile')
      .set('Authorization', `Bearer ${customerB.token}`);
    expect(other.status).toBe(200);
    expect(other.body.profile).toBeNull();
  });

  it('rejects invalid phone, non-Ethiopian country, spoofed ownership fields, and empty patches', async () => {
    for (const body of [
      {},
      { displayName: 'Abebe', phone: '+14155552671' },
      { displayName: 'Abebe', phone: '0911223344', accountId: customerB.accountId },
    ]) {
      const res = await request(app.getHttpServer())
        .put('/customer/profile')
        .set('Authorization', `Bearer ${customerA.token}`)
        .send(body);
      expect(res.status).toBe(400);
    }

    const badCountry = await request(app.getHttpServer())
      .post('/customer/addresses')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ ...addressInput, country: 'US' });
    expect(badCountry.status).toBe(400);

    const spoofed = await request(app.getHttpServer())
      .post('/customer/addresses')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ ...addressInput, accountId: customerB.accountId });
    expect(spoofed.status).toBe(400);
  });

  it('creates, updates, defaults, archives, and isolates saved addresses', async () => {
    const created = await request(app.getHttpServer())
      .post('/customer/addresses')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send(addressInput);
    expect(created.status).toBe(201);
    const first = created.body.address;
    expect(first).toMatchObject({
      label: 'Home',
      recipientPhone: '+251911223344',
      country: 'ET',
      subCity: 'Bole',
      isDefault: false,
    });

    const secondCreated = await request(app.getHttpServer())
      .post('/customer/addresses')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ ...addressInput, label: 'Office', recipientPhone: '0711223344' });
    expect(secondCreated.status).toBe(201);
    const second = secondCreated.body.address;

    const defaulted = await request(app.getHttpServer())
      .post(`/customer/addresses/${first.id}/default`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({});
    expect(defaulted.status).toBe(200);
    expect(defaulted.body.profile.defaultAddressId).toBe(first.id);
    expect(defaulted.body.profile.displayName).toBe('Abebe Bikila');

    const listed = await request(app.getHttpServer())
      .get('/customer/addresses')
      .set('Authorization', `Bearer ${customerA.token}`);
    expect(listed.status).toBe(200);
    expect(listed.body.addresses).toHaveLength(2);
    expect(
      listed.body.addresses.find((row: { id: string }) => row.id === first.id)?.isDefault,
    ).toBe(true);
    expect(
      listed.body.addresses.find((row: { id: string }) => row.id === second.id)?.isDefault,
    ).toBe(false);

    const updated = await request(app.getHttpServer())
      .patch(`/customer/addresses/${first.id}`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ city: 'Adama', deliveryNotes: null, recipientPhone: '0711223344' });
    expect(updated.status).toBe(200);
    expect(updated.body.address).toMatchObject({
      id: first.id,
      city: 'Adama',
      deliveryNotes: null,
      recipientPhone: '+251711223344',
      isDefault: true,
    });

    const emptyPatch = await request(app.getHttpServer())
      .patch(`/customer/addresses/${first.id}`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({});
    expect(emptyPatch.status).toBe(400);

    const crossPatch = await request(app.getHttpServer())
      .patch(`/customer/addresses/${first.id}`)
      .set('Authorization', `Bearer ${customerB.token}`)
      .send({ city: 'Hawassa' });
    expect(crossPatch.status).toBe(404);

    const crossDelete = await request(app.getHttpServer())
      .delete(`/customer/addresses/${first.id}`)
      .set('Authorization', `Bearer ${customerB.token}`);
    expect(crossDelete.status).toBe(404);

    const crossDefault = await request(app.getHttpServer())
      .post(`/customer/addresses/${first.id}/default`)
      .set('Authorization', `Bearer ${customerB.token}`)
      .send({});
    expect(crossDefault.status).toBe(404);

    const archived = await request(app.getHttpServer())
      .delete(`/customer/addresses/${first.id}`)
      .set('Authorization', `Bearer ${customerA.token}`);
    expect(archived.status).toBe(200);
    expect(archived.body.success).toBe(true);

    const profileAfterArchive = await request(app.getHttpServer())
      .get('/customer/profile')
      .set('Authorization', `Bearer ${customerA.token}`);
    expect(profileAfterArchive.body.profile.defaultAddressId).toBeNull();

    const afterArchive = await request(app.getHttpServer())
      .get('/customer/addresses')
      .set('Authorization', `Bearer ${customerA.token}`);
    expect(afterArchive.body.addresses.map((row: { id: string }) => row.id)).toEqual([second.id]);

    const archivedRow = await adminPrisma.customerAddress.findUnique({ where: { id: first.id } });
    expect(archivedRow?.archivedAt).toBeInstanceOf(Date);
  });

  it('enforces owner-only visibility and writes directly at the restricted-role RLS boundary', async () => {
    const ownedRows = await AuthContextManager.withContext(
      { scope: 'customer', accountId: customerB.accountId, identityId: customerB.identityId },
      async () =>
        await rlsPrisma.db.customerAddress.findMany({
          where: { accountId: customerA.accountId },
        }),
    );
    expect(ownedRows).toEqual([]);

    const updateCount = await AuthContextManager.withContext(
      { scope: 'customer', accountId: customerB.accountId, identityId: customerB.identityId },
      async () =>
        await rlsPrisma.db.customerAddress.updateMany({
          where: { accountId: customerA.accountId },
          data: { city: 'Hawassa' },
        }),
    );
    expect(updateCount.count).toBe(0);

    await expect(
      AuthContextManager.withContext(
        { scope: 'customer', accountId: customerB.accountId, identityId: customerB.identityId },
        async () =>
          await rlsPrisma.db.customerAddress.create({
            data: {
              id: generateULID(),
              accountId: customerA.accountId,
              label: 'Spoof',
              recipientName: 'Spoofed Recipient',
              recipientPhone: '+251911223344',
              country: 'ET',
              city: 'Addis Ababa',
              state: 'Addis Ababa',
              street: 'Nowhere',
            },
          }),
      ),
    ).rejects.toBeTruthy();

    const owned = await request(app.getHttpServer())
      .post('/customer/addresses')
      .set('Authorization', `Bearer ${customerB.token}`)
      .send({ ...addressInput, label: 'Owned delete probe' });
    expect(owned.status).toBe(201);

    await expect(
      AuthContextManager.withContext(
        { scope: 'customer', accountId: customerB.accountId, identityId: customerB.identityId },
        async () =>
          await rlsPrisma.db.customerAddress.deleteMany({
            where: { id: owned.body.address.id },
          }),
      ),
    ).rejects.toBeTruthy();
  });

  it('does not rewrite immutable order address snapshots when a saved address changes', async () => {
    await adminPrisma.orderStatus.upsert({
      where: { code: 'pending' },
      create: { code: 'pending', label: 'Pending' },
      update: {},
    });

    const created = await request(app.getHttpServer())
      .post('/customer/addresses')
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ ...addressInput, label: 'Snapshot source' });
    expect(created.status).toBe(201);
    const address = created.body.address;

    const snapshot = {
      street: address.street,
      city: address.city,
      state: address.state,
      subCity: address.subCity,
      woreda: address.woreda,
      country: address.country,
    };
    const orderId = generateULID();
    await adminPrisma.order.create({
      data: {
        id: orderId,
        customerId: customerA.accountId,
        tenantId: `tenant-${RUN}`,
        status: 'pending',
        currency: 'ETB',
        subtotalAmount: '100.00',
        taxAmount: '15.00',
        shippingAmount: '0.00',
        totalAmount: '115.00',
        shippingAddress: snapshot,
        billingAddress: snapshot,
      },
    });

    const updated = await request(app.getHttpServer())
      .patch(`/customer/addresses/${address.id}`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .send({ city: 'Hawassa', street: 'Changed after order creation' });
    expect(updated.status).toBe(200);

    const order = await adminPrisma.order.findUnique({ where: { id: orderId } });
    expect(order?.shippingAddress).toEqual(snapshot);
    expect(order?.billingAddress).toEqual(snapshot);
  });

  it('enforces double-submit CSRF on cookie-authenticated mutations', async () => {
    const registered = await register(`customer-cookie-${RUN}@example.com`, true);
    const jar = parseCookies(registered);
    expect(jar.access).toBeTruthy();
    expect(jar.csrf).toBeTruthy();

    const missingCsrf = await request(app.getHttpServer())
      .put('/customer/profile')
      .set('Cookie', cookieHeader(jar))
      .send({ displayName: 'Cookie Customer', phone: '0911223344' });
    expect(missingCsrf.status).toBe(403);

    const valid = await request(app.getHttpServer())
      .put('/customer/profile')
      .set('Cookie', cookieHeader(jar))
      .set('x-csrf-token', jar.csrf!)
      .send({ displayName: 'Cookie Customer', phone: '0911223344' });
    expect(valid.status).toBe(200);
    expect(valid.body.profile.displayName).toBe('Cookie Customer');
  });
});
