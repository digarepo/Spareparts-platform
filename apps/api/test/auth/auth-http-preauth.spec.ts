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
import { Test } from '@nestjs/testing';
import { AuthModule } from '../../src/auth/auth.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthContextManager } from '../../src/prisma/auth-context.extension';
import { ApiExceptionFilter } from '../../src/http/api-exception.filter';
import { MailService } from '../../src/mail/mail.service';

// The app's PrismaService instantiates PrismaClient from DATABASE_URL.
// Point it at the test database before the module is compiled.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';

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

describe('Auth HTTP pre-auth boundary (real path)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule],
      controllers: [ProbeController],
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

    it('registers a customer identity unauthenticated and issues tokens', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      expect(res.status).toBe(201);
      expect(res.body.accessToken).toBeTruthy();
      expect(res.body.refreshToken).toBeTruthy();
      expect(res.body.user.scopeCode).toBe('customer');
    });

    it('rejects duplicate registration with 409', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email: EMAIL, password: PASSWORD, scopeCode: 'customer' });
      expect(res.status).toBe(409);
      expect(res.body.error?.message).toBe('Registration could not be completed');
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
      const tokenB = first.body.refreshToken as string;

      // Logout via B revokes the whole token family — no active successor.
      const logout = await request(app.getHttpServer())
        .post('/auth/logout')
        .send({ refreshToken: tokenB });
      expect(logout.status).toBe(204);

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
