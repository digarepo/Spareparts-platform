/**
 * Customer cookie-transport integration tests (real HTTP path).
 *
 * Boots the real AuthModule (controller → service → Prisma → PostgreSQL
 * with RLS bootstrap functions) and proves the Phase B customer-session
 * cookie/CSRF posture end to end:
 *
 * - login/register/refresh/logout issue, rotate, and clear HttpOnly
 *   credential cookies without ever placing tokens in the response body
 * - validate/refresh/logout work with cookies alone (no bearer header)
 * - cookie-authenticated mutations fail closed without the double-submit
 *   CSRF header and pass with it
 * - bearer-transport clients are unchanged, even when cookies ride along
 * - refresh rotation is single-flight safe and security revocation is final
 */
import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { SignJWT } from 'jose';
import { AuthModule } from '../../src/auth/auth.module';
import { RedisModule } from '../../src/redis/redis.module';
import { RateLimitInterceptor } from '../../src/http/rate-limit/rate-limit.interceptor';
import { ApiExceptionFilter } from '../../src/http/api-exception.filter';
import { MailService } from '../../src/mail/mail.service';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';
const ADMIN_DATABASE_URL =
  process.env.SEED_DATABASE_URL ||
  (process.env.DATABASE_URL
    ? process.env.DATABASE_URL.replace(/\/[^/?]+(\?.*)?$/, '/test_spareparts')
    : 'postgresql://spareparts:spareparts@localhost:5433/test_spareparts');

process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.REDIS_DB = process.env.REDIS_TEST_DB || '15';
// Plain-HTTP test posture: non-production cookie config relaxes Secure and
// uses the unprefixed cookie names.
delete process.env.CUSTOMER_AUTH_COOKIE_SECURE;
delete process.env.CUSTOMER_AUTH_COOKIE_SAMESITE;

const RUN = Date.now();
const EMAIL = `cookie-transport-${RUN}@example.com`;
const PASSWORD = 'Str0ng!Password';

const ACCESS_COOKIE = 'spareparts_customer_access';
const REFRESH_COOKIE = 'spareparts_customer_refresh';
const CSRF_COOKIE = 'spareparts_customer_csrf';

interface CookieJar {
  access?: string;
  refresh?: string;
  csrf?: string;
}

function parseSetCookies(res: request.Response): {
  jar: CookieJar;
  attributes: Record<string, string>;
} {
  const jar: CookieJar = {};
  const attributes: Record<string, string> = {};
  const header = res.headers['set-cookie'];
  const list = Array.isArray(header) ? header : header ? [header] : [];
  for (const entry of list) {
    const [pair, ...attrs] = entry.split(';').map((part) => part.trim());
    const eq = pair.indexOf('=');
    const name = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    if (name === ACCESS_COOKIE) jar.access = value;
    if (name === REFRESH_COOKIE) jar.refresh = value;
    if (name === CSRF_COOKIE) jar.csrf = value;
    attributes[name] = attrs.join('; ');
  }
  return { jar, attributes };
}

function cookieHeader(jar: CookieJar): string {
  const parts: string[] = [];
  if (jar.access) parts.push(`${ACCESS_COOKIE}=${jar.access}`);
  if (jar.refresh) parts.push(`${REFRESH_COOKIE}=${jar.refresh}`);
  if (jar.csrf) parts.push(`${CSRF_COOKIE}=${jar.csrf}`);
  return parts.join('; ');
}

describe('Customer cookie transport (real path)', () => {
  let app: INestApplication;
  let adminPrisma: PrismaClient;

  beforeAll(async () => {
    adminPrisma = createPrismaClient(ADMIN_DATABASE_URL);
    await adminPrisma.$connect();

    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule, RedisModule],
      providers: [{ provide: APP_INTERCEPTOR, useClass: RateLimitInterceptor }],
    })
      .overrideProvider(MailService)
      .useValue({ send: vi.fn().mockResolvedValue({ status: 'queued', eventId: 'mail-event' }) })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await adminPrisma?.$disconnect();
  });

  describe('cookie issuance', () => {
    it('register with cookie transport sets HttpOnly credential cookies and returns no body tokens', async () => {
      const res = await request(app.getHttpServer()).post('/auth/register').send({
        email: EMAIL,
        password: PASSWORD,
        scopeCode: 'customer',
        credentialTransport: 'cookie',
      });

      expect(res.status).toBe(201);
      expect(res.body.accessToken).toBeUndefined();
      expect(res.body.refreshToken).toBeUndefined();
      expect(res.body.credentialTransport).toBe('cookie');
      expect(res.body.csrfToken).toBeTruthy();
      expect(res.body.accessTokenExpiresAt).toBeGreaterThan(Date.now());
      expect(res.body.user.scopeCode).toBe('customer');

      const { jar, attributes } = parseSetCookies(res);
      expect(jar.access).toBeTruthy();
      expect(jar.refresh).toBeTruthy();
      expect(jar.csrf).toBeTruthy();
      expect(attributes[ACCESS_COOKIE]).toContain('HttpOnly');
      expect(attributes[REFRESH_COOKIE]).toContain('HttpOnly');
      expect(attributes[CSRF_COOKIE] ?? '').not.toContain('HttpOnly');
      expect(attributes[ACCESS_COOKIE]).toContain('Path=/');
      expect(attributes[ACCESS_COOKIE]?.toLowerCase()).toContain('samesite=lax');
      expect(res.body.csrfToken).toBe(jar.csrf);
    });

    it('login with cookie transport sets session cookies without body tokens', async () => {
      const res = await request(app.getHttpServer()).post('/auth/login').send({
        email: EMAIL,
        password: PASSWORD,
        scopeCode: 'customer',
        credentialTransport: 'cookie',
      });

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeUndefined();
      expect(res.body.refreshToken).toBeUndefined();
      expect(res.body.credentialTransport).toBe('cookie');
      const { jar } = parseSetCookies(res);
      expect(jar.access).toBeTruthy();
      expect(jar.refresh).toBeTruthy();
    });

    it('rejects cookie transport for non-customer scopes', async () => {
      const res = await request(app.getHttpServer()).post('/auth/login').send({
        email: EMAIL,
        password: PASSWORD,
        scopeCode: 'tenant',
        tenantId: 'tenant_x',
        credentialTransport: 'cookie',
      });
      expect(res.status).toBe(400);
    });

    it('bearer login remains the default and sets no cookies', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
      expect(res.body.credentialTransport).toBeUndefined();
      expect(res.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('cookie session lifecycle', () => {
    let jar: CookieJar;

    beforeAll(async () => {
      const res = await request(app.getHttpServer()).post('/auth/login').send({
        email: EMAIL,
        password: PASSWORD,
        scopeCode: 'customer',
        credentialTransport: 'cookie',
      });
      expect(res.status).toBe(200);
      jar = parseSetCookies(res).jar;
    });

    it('validates the session through cookies alone and exposes non-secret expiry metadata', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/validate')
        .set('Cookie', cookieHeader(jar));

      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(true);
      expect(res.body.user.scope).toBe('customer');
      expect(res.body.user.identityId).toBeTruthy();
      expect(res.body.accessTokenExpiresAt).toBeGreaterThan(Date.now());
    });

    it('refreshes through the cookie transport with the CSRF header and rotates credential cookies', async () => {
      const accountId = (
        await request(app.getHttpServer()).get('/auth/validate').set('Cookie', cookieHeader(jar))
      ).body.user.accountId as string;

      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', cookieHeader(jar))
        .set('x-csrf-token', jar.csrf!)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeUndefined();
      expect(res.body.credentialTransport).toBe('cookie');
      expect(res.body.csrfToken).toBe(jar.csrf);

      const rotated = parseSetCookies(res).jar;
      expect(rotated.access).toBeTruthy();
      expect(rotated.refresh).toBeTruthy();
      // Note: token strings are second-precision JWTs and can coincide when
      // issuance happens within one second; rotation is therefore proven at
      // the persistence boundary rather than by string inequality.
      const sessions = await adminPrisma.$queryRaw<
        Array<{ revokedAt: Date | null; revokedReasonCode: string | null }>
      >`
        SELECT "revokedAt", "revokedReasonCode" FROM "Session" WHERE "accountId" = ${accountId}
      `;
      expect(sessions.length).toBeGreaterThanOrEqual(2);
      expect(
        sessions.some(
          (row) => row.revokedAt !== null && row.revokedReasonCode === 'token_rotation',
        ),
      ).toBe(true);
      expect(sessions.some((row) => row.revokedAt === null)).toBe(true);
      jar = { ...rotated, csrf: jar.csrf };
    });

    it('logs out through cookies, clears the cookie jar, and revokes the session server-side', async () => {
      const logout = await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', cookieHeader(jar))
        .set('x-csrf-token', jar.csrf!)
        .send({});
      expect(logout.status).toBe(204);

      const cleared = logout.headers['set-cookie'];
      const list = Array.isArray(cleared) ? cleared : cleared ? [cleared] : [];
      const clearedNames = list.map((entry) => entry.split('=')[0]);
      expect(clearedNames).toEqual(
        expect.arrayContaining([ACCESS_COOKIE, REFRESH_COOKIE, CSRF_COOKIE]),
      );

      // Server-side revocation is final: the same refresh cookie fails,
      // and the terminal rejection expires the dead cookie jar.
      const refresh = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', cookieHeader(jar))
        .set('x-csrf-token', jar.csrf!)
        .send({});
      expect(refresh.status).toBe(401);
      const expired = refresh.headers['set-cookie'];
      const expiredList = Array.isArray(expired) ? expired : expired ? [expired] : [];
      expect(expiredList.map((entry) => entry.split('=')[0])).toEqual(
        expect.arrayContaining([ACCESS_COOKIE, REFRESH_COOKIE, CSRF_COOKIE]),
      );

      // The access cookie no longer authenticates either... note: access
      // tokens are stateless JWTs and remain valid until expiry by design;
      // revocation is enforced at the refresh boundary. What must be dead
      // is the session's ability to mint new access tokens, proven above.
    });
  });

  describe('CSRF enforcement', () => {
    let jar: CookieJar;

    beforeAll(async () => {
      const res = await request(app.getHttpServer()).post('/auth/login').send({
        email: EMAIL,
        password: PASSWORD,
        scopeCode: 'customer',
        credentialTransport: 'cookie',
      });
      expect(res.status).toBe(200);
      jar = parseSetCookies(res).jar;
    });

    it('rejects cookie-authenticated mutations without the CSRF header', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', cookieHeader(jar))
        .send({});
      expect(res.status).toBe(403);
    });

    it('rejects cookie-authenticated mutations with a forged CSRF header', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', cookieHeader(jar))
        .set('x-csrf-token', `forged-${'f'.repeat(48)}`)
        .send({});
      expect(res.status).toBe(403);
    });

    it('accepts the mutation when the header matches the cookie exactly', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', cookieHeader(jar))
        .set('x-csrf-token', jar.csrf!)
        .send({});
      expect(res.status).toBe(200);
      const rotated = parseSetCookies(res).jar;
      jar = { access: rotated.access, refresh: rotated.refresh, csrf: jar.csrf };
    });

    it('does not require CSRF for safe methods', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/validate')
        .set('Cookie', cookieHeader(jar));
      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe(EMAIL);
    });

    it('does not require CSRF when no session cookies are present', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      expect(res.status).toBe(200);
    });

    it('bearer requests skip CSRF even when cookies ride along', async () => {
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      expect(login.status).toBe(200);
      const bearer = login.body.accessToken as string;

      const res = await request(app.getHttpServer())
        .post('/auth/email/verification/resend')
        .set('Cookie', cookieHeader(jar))
        .set('Authorization', `Bearer ${bearer}`);
      expect(res.status).not.toBe(403);
    });

    afterAll(async () => {
      // Leave no session behind for other describe blocks.
      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', cookieHeader(jar))
        .set('x-csrf-token', jar.csrf!)
        .send({});
    });
  });

  describe('transport confusion and revocation posture', () => {
    it('rejects a non-customer token presented through the cookie transport', async () => {
      // Forge a syntactically valid platform-scope access token with the
      // test secret. Bearer transport accepts scope diversity; the cookie
      // transport must fail closed for anything but customer scope.
      const secret = new TextEncoder().encode(process.env.JWT_ACCESS_SECRET ?? 'test-secret-123');
      const forged = await new SignJWT({
        sub: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        account_id: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
        scope: 'platform',
        type: 'access',
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuer('spareparts-platform')
        .setAudience('spareparts-api')
        .setIssuedAt()
        .setExpirationTime('15m')
        .sign(secret);

      const res = await request(app.getHttpServer())
        .get('/auth/validate')
        .set('Cookie', `${ACCESS_COOKIE}=${forged}`);
      expect(res.status).toBe(401);
    });

    it('accepts the same non-customer token shape through the bearer transport path validation', async () => {
      // Bearer transport is unchanged: the token itself is cryptographically
      // valid, so validation passes the guard. This proves the scope refusal
      // above is a cookie-transport boundary, not a regression in bearer auth.
      const secret = new TextEncoder().encode(process.env.JWT_ACCESS_SECRET ?? 'test-secret-123');
      const token = await new SignJWT({
        sub: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        account_id: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
        scope: 'platform',
        type: 'access',
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuer('spareparts-platform')
        .setAudience('spareparts-api')
        .setIssuedAt()
        .setExpirationTime('15m')
        .sign(secret);

      const res = await request(app.getHttpServer())
        .get('/auth/validate')
        .set('Authorization', `Bearer ${token}`);
      // The guard accepts the token; downstream authorization lookups are
      // scope-appropriate reads that either resolve or fail closed, but the
      // authentication itself must not be a 401.
      expect(res.status).not.toBe(401);
    });

    it('bearer refresh with a body token remains compatible and returns body tokens', async () => {
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      expect(login.status).toBe(200);

      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: login.body.refreshToken });
      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('password-reset revocation is final for cookie-transport sessions', async () => {
      const email = `cookie-revoke-${RUN}@example.com`;
      const registered = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email, password: PASSWORD, scopeCode: 'customer', credentialTransport: 'cookie' });
      expect(registered.status).toBe(201);
      const jar = parseSetCookies(registered).jar;

      const mailService = app.get(MailService) as unknown as {
        send: ReturnType<typeof vi.fn>;
      };
      mailService.send.mockClear();
      await request(app.getHttpServer()).post('/auth/password/reset').send({ email });
      const message = mailService.send.mock.calls.at(-1)?.[0]?.message;
      const token = decodeURIComponent(
        message.text.match(/reset-password\?token=([^\s]+)/)?.[1] ?? '',
      );
      const confirmed = await request(app.getHttpServer())
        .post('/auth/password/reset/confirm')
        .send({ token, password: 'An0ther!Password' });
      expect(confirmed.status).toBe(200);

      const refresh = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', cookieHeader(jar))
        .set('x-csrf-token', jar.csrf!)
        .send({});
      expect(refresh.status).toBe(401);
    });
  });

  describe('refresh rotation single-flight semantics', () => {
    it('concurrent refreshes with the same cookie resolve to a usable successor session', async () => {
      const email = `cookie-race-${RUN}@example.com`;
      const registered = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email, password: PASSWORD, scopeCode: 'customer', credentialTransport: 'cookie' });
      expect(registered.status).toBe(201);
      const jar = parseSetCookies(registered).jar;

      const [first, second] = await Promise.all([
        request(app.getHttpServer())
          .post('/auth/refresh')
          .set('Cookie', cookieHeader(jar))
          .set('x-csrf-token', jar.csrf!)
          .send({}),
        request(app.getHttpServer())
          .post('/auth/refresh')
          .set('Cookie', cookieHeader(jar))
          .set('x-csrf-token', jar.csrf!)
          .send({}),
      ]);

      // Single-flight semantics: at least one refresh succeeds; the race
      // grace period means both may succeed. Neither may be a server error.
      expect([first.status, second.status]).not.toContain(500);
      const successes = [first, second].filter((res) => res.status === 200);
      expect(successes.length).toBeGreaterThanOrEqual(1);

      // The documented retry contract: a client retrying with the original
      // credential inside the rotation grace window succeeds because an
      // active successor session exists. This is what makes concurrent
      // single-flight refresh safe for browser tabs.
      const retry = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', cookieHeader(jar))
        .set('x-csrf-token', jar.csrf!)
        .send({});
      expect(retry.status).toBe(200);

      // The retry's rotation is the newest active successor and must
      // produce a working session chain.
      const rotated = parseSetCookies(retry).jar;
      expect(rotated.refresh).toBeTruthy();
      const followup = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', cookieHeader({ ...rotated, csrf: jar.csrf }))
        .set('x-csrf-token', jar.csrf!)
        .send({});
      expect(followup.status).toBe(200);
    });
  });
});
