/**
 * Real HTTP-path pre-auth boundary tests.
 *
 * Unlike the mocked IAM specs, this suite boots the actual AuthModule
 * (real AuthController → AuthService → PrismaService → fail-closed
 * extension → real PostgreSQL + RLS bootstrap functions) and exercises
 * register/login/refresh/logout over supertest. It proves the production
 * execution path — the path that previously threw
 * AUTH_CONTEXT_REQUIRED for every anonymous request.
 */
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Controller, Get, INestApplication } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AuthModule } from '../../src/auth/auth.module';
import { RedisModule } from '../../src/redis/redis.module';
import { RateLimitInterceptor } from '../../src/http/rate-limit/rate-limit.interceptor';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthContextManager } from '../../src/prisma/auth-context.extension';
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

// The app's PrismaService instantiates PrismaClient from DATABASE_URL.
// Point it at the test database before the module is compiled.
process.env.DATABASE_URL = TEST_DATABASE_URL;
// The module-owned Redis client must share the logical test database whose
// rate-limit keys are cleared by the global integration-test setup.
process.env.REDIS_DB = process.env.REDIS_TEST_DB || '15';

/**
 * Probe endpoint that touches a protected model with no authentication.
 * Used to prove the fail-closed extension still denies anonymous data
 * access even when request headers try to forge a context.
 */
@Controller('probe')
class ProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('accounts')
  async listAccounts() {
    return this.prisma.db.account.findMany({ take: 1 });
  }
}

const RUN = Date.now();
const EMAIL = `http-preauth-${RUN}@example.com`;
const PASSWORD = 'Str0ng!Password';

function verificationTokenFromText(text: string | undefined): string {
  const encoded = text?.match(/verify-email\?token=([^\s]+)/)?.[1] ?? '';
  return decodeURIComponent(encoded);
}

function overrideEnv(name: string, value: string): () => void {
  const previous = process.env[name];
  process.env[name] = value;
  return () => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  };
}

describe('Auth HTTP pre-auth boundary (real path)', () => {
  let app: INestApplication;
  let adminPrisma: PrismaClient;
  let customerAccessToken: string;
  let customerIdentityId: string;
  let registrationVerificationToken: string;

  beforeAll(async () => {
    adminPrisma = createPrismaClient(ADMIN_DATABASE_URL);
    await adminPrisma.$connect();

    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule, RedisModule],
      controllers: [ProbeController],
      providers: [{ provide: APP_INTERCEPTOR, useClass: RateLimitInterceptor }],
    })
      .overrideProvider(MailService)
      .useValue({ send: vi.fn().mockResolvedValue({ status: 'queued', eventId: 'mail-event' }) })
      .compile();

    app = moduleRef.createNestApplication();
    // Match production wiring in main.ts.
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await adminPrisma?.$disconnect();
  });

  describe('registration', () => {
    it('rejects malformed requests before any data access', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: EMAIL, password: PASSWORD }); // missing scopeCode
      expect(res.status).toBe(400);
    });

    it('rejects platform self-registration', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: `platform-${RUN}@example.com`, password: PASSWORD, scopeCode: 'platform' });
      expect(res.status).toBe(401);
    });

    it('rejects tenant self-registration even with a tenantId', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          email: `tenant-${RUN}@example.com`,
          password: PASSWORD,
          scopeCode: 'tenant',
          tenantId: 'tenant_forge_attempt',
        });
      expect(res.status).toBe(401);
    });

    it('registers a customer identity unauthenticated, issues tokens, and sends verification email', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      expect(res.status).toBe(201);
      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
      expect(res.body.user.scopeCode).toBe('customer');
      expect(res.body.user.emailVerified).toBe(false);

      customerAccessToken = res.body.accessToken;
      customerIdentityId = res.body.user.identityId;

      const mailService = app.get(MailService) as unknown as { send: ReturnType<typeof vi.fn> };
      const verificationCall = mailService.send.mock.calls.find(
        ([input]) => input.template === 'email_verification' && input.message.to === EMAIL,
      );
      expect(verificationCall).toBeTruthy();
      expect(verificationCall?.[0].message.text).toContain('/account/verify-email?token=');
      expect(verificationCall?.[0].message.text).toContain('expires in 24 hours');
      registrationVerificationToken = verificationTokenFromText(verificationCall?.[0].message.text);
      expect(registrationVerificationToken.length).toBeGreaterThan(32);
    });

    it('rejects duplicate registration with 409', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      expect(res.status).toBe(409);
      expect(res.body.error?.message).toBe('Registration could not be completed');
    });

    it('persists initial profile preferences atomically with registration', async () => {
      const email = `profile-${RUN}@example.com`;
      const res = await request(app.getHttpServer()).post('/auth/register').send({
        email,
        password: PASSWORD,
        scopeCode: 'customer',
        displayName: 'Abebe Kebede',
        phone: '0911223344',
      });
      expect(res.status).toBe(201);

      const profile = await adminPrisma.customerProfile.findFirst({
        where: { account: { identity: { email } } },
      });
      expect(profile?.displayName).toBe('Abebe Kebede');
      expect(profile?.phone).toBe('+251911223344');
    });

    it('creates no profile row when registration carries no preferences', async () => {
      const email = `no-profile-${RUN}@example.com`;
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email, password: PASSWORD, scopeCode: 'customer' });
      expect(res.status).toBe(201);

      const profile = await adminPrisma.customerProfile.findFirst({
        where: { account: { identity: { email } } },
      });
      expect(profile).toBeNull();
    });

    it('rejects malformed phone numbers before any write', async () => {
      const email = `bad-phone-${RUN}@example.com`;
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email, password: PASSWORD, scopeCode: 'customer', phone: '12345' });
      expect(res.status).toBe(400);

      const identity = await adminPrisma.identity.findUnique({ where: { email } });
      expect(identity).toBeNull();
    });

    it('rejects unexpected registration fields under the strict contract', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          email: `strict-${RUN}@example.com`,
          password: PASSWORD,
          scopeCode: 'customer',
          role: 'platform_admin',
        });
      expect(res.status).toBe(400);
    });
  });

  describe('login', () => {
    it('authenticates valid credentials', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
    });

    it('rejects a wrong password', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: 'WrongPassword1!', scopeCode: 'customer' });
      expect(res.status).toBe(401);
      expect(res.body.error?.message).toBe('Invalid credentials');
    });

    it('rejects an unknown email', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: `nobody-${RUN}@example.com`, password: PASSWORD, scopeCode: 'customer' });
      expect(res.status).toBe(401);
      expect(res.body.error?.message).toBe('Invalid credentials');
    });

    it('does not enumerate cross-scope accounts (customer creds, tenant scope)', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'tenant', tenantId: 'tenant_x' });
      expect(res.status).toBe(401);
      expect(res.body.error?.message).toBe('Invalid credentials');
      expect(res.body.error?.message ?? '').not.toMatch(/tenant_x.*exists/i);
    });
  });

  describe('email verification lifecycle', () => {
    it('persists only the token hash, keeps the new identity unverified, and audits issuance', async () => {
      const validated = await request(app.getHttpServer())
        .get('/auth/validate')
        .set('Authorization', `Bearer ${customerAccessToken}`);
      expect(validated.status).toBe(200);
      expect(validated.body.user.emailVerified).toBe(false);

      const tokenHash = createHash('sha256').update(registrationVerificationToken).digest('hex');
      const tokenRows = await adminPrisma.$queryRaw<
        Array<{ token_hash: string; used_at: Date | null; expires_at: Date }>
      >`
        SELECT token_hash, used_at, expires_at
        FROM email_verification_tokens
        WHERE token_hash = ${tokenHash}
      `;
      expect(tokenRows).toHaveLength(1);
      expect(tokenRows[0]?.token_hash).toBe(tokenHash);
      expect(tokenRows[0]?.token_hash).not.toBe(registrationVerificationToken);
      expect(tokenRows[0]?.used_at).toBeNull();
      expect(tokenRows[0]!.expires_at.getTime()).toBeGreaterThan(Date.now());

      const identities = await adminPrisma.$queryRaw<Array<{ email_verified_at: Date | null }>>`
        SELECT email_verified_at FROM "Identity" WHERE id = ${customerIdentityId}
      `;
      expect(identities[0]?.email_verified_at).toBeNull();

      const auditRows = await adminPrisma.$queryRaw<Array<{ eventType: string }>>`
        SELECT "eventType" FROM auth_events
        WHERE "identityId" = ${customerIdentityId}
          AND "eventType" = 'email_verification_request'
      `;
      expect(auditRows).toHaveLength(1);
    });

    it('rejects forged and expired verification tokens without changing state', async () => {
      const forged = await request(app.getHttpServer())
        .post('/auth/email/verification/confirm')
        .send({ token: `forged-${'f'.repeat(48)}` });
      expect(forged.status).toBe(401);

      const tokenHash = createHash('sha256').update(registrationVerificationToken).digest('hex');
      await adminPrisma.$executeRaw`
        UPDATE email_verification_tokens
        SET expires_at = now() - interval '1 minute'
        WHERE token_hash = ${tokenHash}
      `;
      const expired = await request(app.getHttpServer())
        .post('/auth/email/verification/confirm')
        .send({ token: registrationVerificationToken });
      expect(expired.status).toBe(401);

      const identities = await adminPrisma.$queryRaw<Array<{ email_verified_at: Date | null }>>`
        SELECT email_verified_at FROM "Identity" WHERE id = ${customerIdentityId}
      `;
      expect(identities[0]?.email_verified_at).toBeNull();
    });

    it('requires authentication for resend', async () => {
      const res = await request(app.getHttpServer()).post('/auth/email/verification/resend');
      expect(res.status).toBe(401);
    });

    it('resends for the owning customer, supersedes the old link, and completes once', async () => {
      const mailService = app.get(MailService) as unknown as { send: ReturnType<typeof vi.fn> };
      mailService.send.mockClear();

      const resent = await request(app.getHttpServer())
        .post('/auth/email/verification/resend')
        .set('Authorization', `Bearer ${customerAccessToken}`);
      expect(resent.status).toBe(202);
      expect(resent.body).toEqual({ accepted: true, emailVerified: false });
      expect(mailService.send).toHaveBeenCalledTimes(1);
      expect(mailService.send.mock.calls[0]?.[0]).toMatchObject({
        template: 'email_verification',
        message: { to: EMAIL },
      });

      const replacementToken = verificationTokenFromText(
        mailService.send.mock.calls[0]?.[0]?.message?.text,
      );
      expect(replacementToken.length).toBeGreaterThan(32);
      expect(replacementToken).not.toBe(registrationVerificationToken);

      const oldHash = createHash('sha256').update(registrationVerificationToken).digest('hex');
      const oldRows = await adminPrisma.$queryRaw<Array<{ used_at: Date | null }>>`
        SELECT used_at FROM email_verification_tokens WHERE token_hash = ${oldHash}
      `;
      expect(oldRows[0]?.used_at).not.toBeNull();

      const confirmed = await request(app.getHttpServer())
        .post('/auth/email/verification/confirm')
        .send({ token: replacementToken });
      expect(confirmed.status).toBe(200);
      expect(confirmed.body).toEqual({ verified: true });

      const validated = await request(app.getHttpServer())
        .get('/auth/validate')
        .set('Authorization', `Bearer ${customerAccessToken}`);
      expect(validated.status).toBe(200);
      expect(validated.body.user.emailVerified).toBe(true);

      const identities = await adminPrisma.$queryRaw<Array<{ email_verified_at: Date | null }>>`
        SELECT email_verified_at FROM "Identity" WHERE id = ${customerIdentityId}
      `;
      expect(identities[0]?.email_verified_at).toBeInstanceOf(Date);

      const auditRows = await adminPrisma.$queryRaw<Array<{ eventType: string }>>`
        SELECT "eventType" FROM auth_events
        WHERE "identityId" = ${customerIdentityId}
          AND "eventType" IN ('email_verification_request', 'email_verification_complete')
      `;
      expect(auditRows.map((row) => row.eventType)).toEqual(
        expect.arrayContaining(['email_verification_request', 'email_verification_complete']),
      );

      const replayed = await request(app.getHttpServer())
        .post('/auth/email/verification/confirm')
        .send({ token: replacementToken });
      expect(replayed.status).toBe(401);

      mailService.send.mockClear();
      const resendAfterVerified = await request(app.getHttpServer())
        .post('/auth/email/verification/resend')
        .set('Authorization', `Bearer ${customerAccessToken}`);
      expect(resendAfterVerified.status).toBe(202);
      expect(resendAfterVerified.body).toEqual({ accepted: true, emailVerified: true });
      expect(mailService.send).not.toHaveBeenCalled();
    });
  });

  describe('password recovery', () => {
    const resetEmail = `reset-${RUN}@example.com`;
    const replacementPassword = 'Repl3cement!Password';
    let refreshTokenBeforeReset: string;

    beforeAll(async () => {
      const registered = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: resetEmail, password: PASSWORD, scopeCode: 'customer' });
      expect(registered.status).toBe(201);
      const loggedIn = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: resetEmail, password: PASSWORD, scopeCode: 'customer' });
      expect(loggedIn.status).toBe(200);
      refreshTokenBeforeReset = loggedIn.body.refreshToken;
    });

    it('returns the same acknowledgement for known and unknown customer emails', async () => {
      const mailService = app.get(MailService) as unknown as { send: ReturnType<typeof vi.fn> };
      mailService.send.mockClear();

      const known = await request(app.getHttpServer())
        .post('/auth/password/reset')
        .send({ email: resetEmail });
      const unknown = await request(app.getHttpServer())
        .post('/auth/password/reset')
        .send({ email: `missing-${RUN}@example.com` });

      expect(known.status).toBe(202);
      expect(unknown.status).toBe(202);
      expect(known.body).toEqual({ accepted: true });
      expect(unknown.body).toEqual({ accepted: true });
      expect(mailService.send).toHaveBeenCalledTimes(1);
      expect(mailService.send.mock.calls[0]?.[0]).toMatchObject({
        template: 'password_reset',
        message: { to: resetEmail },
      });
    });

    it('completes a single-use reset, rotates the credential, and revokes prior sessions', async () => {
      const mailService = app.get(MailService) as unknown as { send: ReturnType<typeof vi.fn> };
      const message = mailService.send.mock.calls.at(-1)?.[0]?.message;
      expect(message?.text).toContain('/account/reset-password?token=');
      const token = decodeURIComponent(
        message.text.match(/reset-password\?token=([^\s]+)/)?.[1] ?? '',
      );
      expect(token.length).toBeGreaterThan(32);

      const prisma = app.get(PrismaService);
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const storedToken = await AuthContextManager.withPreAuthContext('customer', undefined, () =>
        prisma.db.passwordResetToken.findUnique({ where: { tokenHash } }),
      );
      expect(storedToken?.tokenHash).toBeTruthy();
      expect(storedToken?.tokenHash).not.toBe(token);

      const confirmed = await request(app.getHttpServer())
        .post('/auth/password/reset/confirm')
        .send({ token, password: replacementPassword });
      expect(confirmed.status).toBe(200);
      expect(confirmed.body).toEqual({ success: true });

      const oldLogin = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: resetEmail, password: PASSWORD, scopeCode: 'customer' });
      expect(oldLogin.status).toBe(401);
      const newLogin = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: resetEmail, password: replacementPassword, scopeCode: 'customer' });
      expect(newLogin.status).toBe(200);

      const oldRefresh = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: refreshTokenBeforeReset });
      expect(oldRefresh.status).toBe(401);

      const reused = await request(app.getHttpServer())
        .post('/auth/password/reset/confirm')
        .send({ token, password: 'An0ther!Password' });
      expect(reused.status).toBe(401);
    });
  });

  describe('authentication recovery abuse controls', () => {
    it('throttles repeated reset requests while keeping the unknown-account acknowledgement non-enumerating', async () => {
      const restore = overrideEnv('RATE_LIMIT_AUTH_PASSWORD_RESET_REQUEST_PER_MINUTE', '1');
      try {
        const email = `reset-abuse-${RUN}@example.com`;
        const first = await request(app.getHttpServer())
          .post('/auth/password/reset')
          .send({ email });
        const repeated = await request(app.getHttpServer())
          .post('/auth/password/reset')
          .send({ email });

        expect(first.status).toBe(202);
        expect(first.body).toEqual({ accepted: true });
        expect(repeated.status).toBe(429);
        expect(repeated.body.error?.code).toBe('RATE_LIMITED');
        expect(repeated.body.error?.message).toBe('Rate limit exceeded');
        expect(repeated.headers['retry-after']).toBeTruthy();
      } finally {
        restore();
      }
    });

    it('throttles repeated password-reset confirmation attempts before token verification work continues', async () => {
      const restore = overrideEnv('RATE_LIMIT_AUTH_PASSWORD_RESET_CONFIRM_PER_MINUTE', '1');
      try {
        const token = `forged-reset-${'r'.repeat(48)}`;
        const first = await request(app.getHttpServer())
          .post('/auth/password/reset/confirm')
          .send({ token, password: 'An0ther!Password' });
        const repeated = await request(app.getHttpServer())
          .post('/auth/password/reset/confirm')
          .send({ token, password: 'An0ther!Password' });

        expect(first.status).toBe(401);
        expect(repeated.status).toBe(429);
        expect(repeated.body.error?.code).toBe('RATE_LIMITED');
      } finally {
        restore();
      }
    });

    it('throttles repeated email-verification confirmation attempts', async () => {
      const restore = overrideEnv('RATE_LIMIT_AUTH_EMAIL_VERIFICATION_CONFIRM_PER_MINUTE', '1');
      try {
        const token = `forged-verification-${'v'.repeat(48)}`;
        const first = await request(app.getHttpServer())
          .post('/auth/email/verification/confirm')
          .send({ token });
        const repeated = await request(app.getHttpServer())
          .post('/auth/email/verification/confirm')
          .send({ token });

        expect(first.status).toBe(401);
        expect(repeated.status).toBe(429);
        expect(repeated.body.error?.code).toBe('RATE_LIMITED');
      } finally {
        restore();
      }
    });

    it('throttles repeated authenticated verification resends without blocking the first resend', async () => {
      const email = `verification-abuse-${RUN}@example.com`;
      const registered = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email, password: PASSWORD, scopeCode: 'customer' });
      expect(registered.status).toBe(201);

      const restore = overrideEnv('RATE_LIMIT_AUTH_EMAIL_VERIFICATION_RESEND_PER_MINUTE', '1');
      try {
        const mailService = app.get(MailService) as unknown as {
          send: ReturnType<typeof vi.fn>;
        };
        mailService.send.mockClear();
        const authorization = { Authorization: `Bearer ${registered.body.accessToken}` };
        const first = await request(app.getHttpServer())
          .post('/auth/email/verification/resend')
          .set(authorization);
        const repeated = await request(app.getHttpServer())
          .post('/auth/email/verification/resend')
          .set(authorization);

        expect(first.status).toBe(202);
        expect(first.body).toEqual({ accepted: true, emailVerified: false });
        expect(mailService.send).toHaveBeenCalledTimes(1);
        expect(repeated.status).toBe(429);
        expect(repeated.body.error?.code).toBe('RATE_LIMITED');
        expect(mailService.send).toHaveBeenCalledTimes(1);
      } finally {
        restore();
      }
    });
  });

  describe('refresh / session lifecycle', () => {
    let refreshToken: string;
    let accessToken: string;

    beforeAll(async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      expect(res.status).toBe(200);
      refreshToken = res.body.refreshToken;
      accessToken = res.body.accessToken;
    });

    it('rotates a valid refresh token', async () => {
      const res = await request(app.getHttpServer()).post('/auth/refresh').send({ refreshToken });
      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
      expect(res.body.refreshToken).not.toBe(refreshToken);
      refreshToken = res.body.refreshToken;
      accessToken = res.body.accessToken;
    });

    it('rejects a malformed refresh token at contract validation', async () => {
      // 'not.a.token' fails the contract schema → 400 before any data access.
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: 'not.a.token' });
      expect(res.status).toBe(400);
    });

    it('rejects a structurally valid but forged refresh token', async () => {
      // A JWT-shaped token signed with the wrong key passes schema
      // validation but fails signature verification → 401.
      const forged =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
        Buffer.from(JSON.stringify({ sub: 'x', family: 'x', scope: 'customer' })).toString(
          'base64url',
        ) +
        '.forgedsignature';
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: forged });
      expect(res.status).toBe(401);
    });

    it('authenticates the rotated access token on a guarded route', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/validate')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(true);
      expect(res.body.user.scope).toBe('customer');
    });

    it('logout revokes the session and the token cannot be replayed', async () => {
      const logout = await request(app.getHttpServer()).post('/auth/logout').send({ refreshToken });
      expect(logout.status).toBe(204);

      const res = await request(app.getHttpServer()).post('/auth/refresh').send({ refreshToken });
      expect(res.status).toBe(401);
    });
  });

  describe('refresh rotation grace (successor session)', () => {
    it('replaying a just-rotated token is allowed only while a successor is active', async () => {
      // Fresh login → token A
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      const tokenA = login.body.refreshToken as string;

      // Rotate: A revoked, successor session B created
      const first = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: tokenA });
      expect(first.status).toBe(200);
      const tokenB = first.body.refreshToken as string;

      // Replay of A within the grace window succeeds BECAUSE an active
      // successor exists (covers the refresh race / double-tap retry).
      const replay = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: tokenA });
      expect(replay.status).toBe(200);

      // Replaying B after it too was rotated out by the replay still
      // resolves (its own successor now exists) — then terminate cleanly.
      const second = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: replay.body.refreshToken });
      expect(second.status).toBe(200);
      await request(app.getHttpServer())
        .post('/auth/logout')
        .send({ refreshToken: second.body.refreshToken });
    });

    it('a rotated token whose successor was revoked is rejected', async () => {
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      const tokenA = login.body.refreshToken as string;

      const first = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: tokenA });
      // The rotation is a fixture precondition: without it A's session is
      // still active and the final replay succeeds for the wrong reason.
      expect(first.status).toBe(200);
      const tokenB = first.body.refreshToken as string;

      // Logout via B revokes the whole token family — no active successor.
      const logout = await request(app.getHttpServer())
        .post('/auth/logout')
        .send({ refreshToken: tokenB });
      expect(logout.status).toBe(204);

      // The 204 contract is deliberately a no-op on invalid tokens, so it is
      // not revocation evidence on its own. Replaying B proves the successor
      // session is dead before the test relies on that fact.
      const replayB = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: tokenB });
      expect(replayB.status).toBe(401);

      // A's grace cannot apply: its successor (B's session) is revoked.
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: tokenA });
      expect(res.status).toBe(401);
    });
  });

  describe('anonymous hardening', () => {
    it('rejects unauthenticated access to guarded routes', async () => {
      const res = await request(app.getHttpServer()).get('/auth/validate');
      expect(res.status).toBe(401);
    });

    it('fails closed on protected models — no data leaks to anonymous callers', async () => {
      const res = await request(app.getHttpServer()).get('/probe/accounts');
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('identityId');
      expect(JSON.stringify(res.body)).not.toContain('Account');
    });

    it('client-supplied actor headers cannot manufacture an elevated context', async () => {
      const res = await request(app.getHttpServer())
        .get('/probe/accounts')
        .set('x-actor-kind', 'platform')
        .set('x-scope', 'platform')
        .set('x-user-id', 'forged_admin');
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('identityId');
    });
  });
});
