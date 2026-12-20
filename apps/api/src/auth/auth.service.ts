import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  Logger,
  Optional,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PasswordService } from '../infrastructure/password.service';
import { AuthContextManager } from '../prisma/auth-context.extension';
import { AuditService } from './audit.service';
import { MailService } from '../mail/mail.service';
import {
  AuthService as DomainAuthService,
  AuthenticationResult,
} from '../../../../domains/iam/auth/auth.functions';
import { IdentityModel, AccountModel } from '../../../../domains/iam/models';
import { canIdentityAuthenticate, canAccountAuthenticate } from '../../../../domains/iam/models';
import { generateULID } from '@spareparts/contracts';
import { SignJWT, jwtVerify } from 'jose';
import { jwtConfigFromEnv, type JwtRuntimeConfig } from '../infrastructure/jwt-config';
import { verifyTotp } from '../infrastructure/totp';
import type { AuthResponse, MfaChallengeResponse } from '@spareparts/contracts/iam';
import type { PasswordAuthRequest } from '@spareparts/contracts/iam';
import type { Scope } from '@spareparts/contracts';

/**
 * Precomputed argon2id hash (current parameter version) of a fixed
 * nonexistent credential. Early login failures verify against it so response
 * timing cannot reveal whether the identity or scoped account exists
 * (SEC13-021). The value is never a real credential.
 */
const LOGIN_TIMING_EQUALIZER_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$qbRogTvIjeKd93o/JQoLxQ$ol81eaW/EGXIi0gU4xj5Z8GMV6TZqagWIQ/xmoqACnI';

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * API layer authentication service.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** Domain services and Prisma persistence
 * - **Invariants:** Thin wrapper around domain logic, no authentication logic here
 * - **Threading/Async:** All operations are async and transaction-safe
 * - **Side effects:** Database mutations, audit logging
 * - **Tenancy:** Enforces tenant isolation at data access layer
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly domainAuthService: DomainAuthService;
  private readonly jwtConfig: JwtRuntimeConfig;
  private readonly mfaTicketSecret: Uint8Array;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly passwordService: PasswordService,
    @Optional() private readonly mailService?: MailService,
  ) {
    this.jwtConfig = jwtConfigFromEnv();
    this.domainAuthService = new DomainAuthService(this.jwtConfig);
    this.mfaTicketSecret = new TextEncoder().encode(this.jwtConfig.accessSecret);
  }

  /**
   * Registers a new identity and account.
   *
   * @param params - Registration parameters
   * @returns Authentication response with tokens
   *
   * @throws ConflictException - When email already exists
   * @throws UnauthorizedException - When registration fails
   *
   * @remarks
   * - Creates identity, account, and credentials in transaction
   * - Uses domain service for authentication logic
   * - Records comprehensive audit trail
   */
  async register(params: {
    email: string;
    password: string;
    scope: string;
    tenantId?: string;
    displayName?: string;
    phone?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthResponse> {
    return await AuthContextManager.withPreAuthContext(params.scope, params.tenantId, () =>
      this.registerInBoundary(params),
    );
  }

  /**
   * Registers a prospective merchant tenant and its owner atomically.
   *
   * @remarks
   * - Pre-auth public endpoint: the ONLY write path is the SECURITY DEFINER
   *   bootstrap function; no session or tokens are issued
   * - The tenant starts in `pending` lifecycle status: invisible to the
   *   storefront and inoperable until platform approval activates it
   * - Login itself is not blocked for pending tenants so owners can complete
   *   compliance data while awaiting review; operational surfaces decide
   *   their own availability posture
   */
  async registerTenant(params: {
    tenantName: string;
    email: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ tenantId: string; tenantName: string; status: 'pending' }> {
    return await AuthContextManager.withPreAuthContext('tenant', undefined, async () => {
      const existingIdentity = await this.prisma.db.identity.findUnique({
        where: { email: params.email },
      });
      if (existingIdentity) {
        await this.auditService.recordAuthFailure({
          identityId: existingIdentity.id,
          eventType: 'register_failure',
          scope: 'tenant',
          failureReason: 'Email already exists',
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
        throw new ConflictException('Email already registered');
      }

      const passwordHash = (await this.passwordService.hashPassword(params.password)).hash;
      const tenantId = generateULID();
      const identityId = generateULID();
      const accountId = generateULID();
      const created = await this.prisma.db.$queryRaw<
        Array<{ tenant_id: string; identity_id: string; account_id: string }>
      >`
        SELECT * FROM app.bootstrap_register_tenant(
          ${tenantId},
          ${params.tenantName},
          ${identityId},
          ${params.email},
          ${passwordHash},
          ${accountId}
        )
      `;
      const row = created[0];
      if (!row) {
        throw new Error('Tenant bootstrap registration returned no row');
      }

      await this.auditService.recordAuthSuccess({
        identityId,
        accountId,
        eventType: 'register_success',
        scope: 'tenant',
        tenantId,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });

      return { tenantId: row.tenant_id, tenantName: params.tenantName.trim(), status: 'pending' };
    });
  }

  /**
   * Registration body executed inside the pre-auth boundary.
   *
   * @remarks
   * - Self-registration is customer-scope only. Platform and tenant
   *   accounts are provisioned by privileged flows (invites, tenant
   *   onboarding), never by anonymous self-registration.
   */
  private async registerInBoundary(params: {
    email: string;
    password: string;
    scope: string;
    tenantId?: string;
    displayName?: string;
    phone?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthResponse> {
    try {
      // Validate scope and tenant context
      this.validateScopeContext(params.scope, params.tenantId);
      this.validateSelfRegistrationScope(params.scope, params.tenantId);

      // Check for existing identity
      const existingIdentity = await this.prisma.db.identity.findUnique({
        where: { email: params.email },
      });

      if (existingIdentity) {
        await this.auditService.recordAuthFailure({
          identityId: existingIdentity.id,
          eventType: 'register_failure',
          scope: params.scope,
          tenantId: params.tenantId,
          failureReason: 'Email already exists',
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
        throw new ConflictException('Registration could not be completed');
      }

      // Create identity, account, and credential atomically via the
      // SECURITY DEFINER bootstrap function. Anonymous callers have no
      // table-level INSERT/SELECT on Account; the function (owned by the
      // dedicated bootstrap role) is the only write path.
      const passwordHash = await this.domainAuthService['passwordService'].hashPassword(
        params.password,
      );
      const identityId = generateULID();
      const accountId = generateULID();
      const created = await this.prisma.db.$queryRaw<
        Array<{
          identity_id: string;
          email: string;
          identity_created_at: Date;
          identity_updated_at: Date;
          account_id: string;
          account_created_at: Date;
          account_updated_at: Date;
        }>
      >`
        SELECT * FROM app.bootstrap_register_customer(
          ${identityId},
          ${params.email},
          ${passwordHash},
          ${accountId},
          ${params.displayName ?? null},
          ${params.phone ?? null}
        )
      `;
      const row = created[0];
      if (!row) {
        throw new Error('Bootstrap registration returned no row');
      }

      // Convert to domain models
      const identityModel: IdentityModel = {
        id: row.identity_id,
        email: row.email,
        lifecycleStatusCode: 'active',
        createdAt: row.identity_created_at,
        updatedAt: row.identity_updated_at,
      };

      const accountModel: AccountModel = {
        id: row.account_id,
        identityId: row.identity_id,
        scopeCode: params.scope as Scope,
        tenantId: params.tenantId,
        accountStatusCode: 'active',
        createdAt: row.account_created_at,
        updatedAt: row.account_updated_at,
      };

      // Use domain service for authentication (auto-auth for new registration)
      const authResult = await this.domainAuthService.authenticate(
        params.email,
        params.password,
        identityModel,
        accountModel,
        await this.domainAuthService['passwordService'].hashPassword(params.password),
      );

      // Create the session bound to the issued refresh-token family via
      // the SECURITY DEFINER bootstrap function (validates scope/tenant
      // against the parent account; anonymous callers cannot write Session).
      await this.prisma.db.$executeRaw`
        SELECT * FROM app.insert_auth_session(
          ${authResult.session.id},
          ${authResult.session.identityId},
          ${authResult.session.accountId},
          ${authResult.session.scope},
          ${authResult.session.tenantId || null}::TEXT,
          ${authResult.tokenFamily},
          ${new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}::TIMESTAMP
        )
      `;

      // Record successful registration
      await this.auditService.recordAuthSuccess({
        identityId,
        accountId,
        eventType: 'register_success',
        scope: params.scope,
        tenantId: params.tenantId,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });

      // Verification must never make the already-created account unusable.
      // A delivery or issuance failure is logged and the customer can request
      // a fresh link after signing in; login and guest checkout are unaffected.
      try {
        const verification = await this.issueEmailVerificationToken({
          identityId,
          accountId,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
        const delivery = await this.sendEmailVerificationEmail({
          email: params.email,
          token: verification.token,
        });
        if (delivery !== 'queued') {
          this.logger.warn(`Verification email delivery was not queued for identity ${identityId}`);
        }
      } catch (error) {
        this.logger.error(
          `Email verification issuance failed for identity ${identityId}`,
          error instanceof Error ? error.message : String(error),
        );
      }

      this.logger.log(`Identity registered: ${identityId}`);

      return this.mapDomainResultToResponse(authResult, { emailVerified: false });
    } catch (error) {
      if (error instanceof ConflictException) {
        throw error;
      }

      this.logger.error('Registration failed:', error);
      await this.auditService.recordAuthFailure({
        eventType: 'register_failure',
        failureReason: 'Registration failed',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });

      throw new UnauthorizedException('Registration failed');
    }
  }

  /**
   * Authenticates credentials and issues tokens.
   *
   * @param params - Login parameters
   * @returns Authentication response with tokens
   *
   * @throws UnauthorizedException - When credentials are invalid
   *
   * @remarks
   * - Uses domain service for authentication logic
   * - Validates identity and account lifecycle
   * - Records authentication attempts
   */
  async login(params: {
    email: string;
    password: string;
    scope?: string;
    tenantId?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthResponse | MfaChallengeResponse> {
    const effectiveScope = params.scope || 'customer';
    return await AuthContextManager.withPreAuthContext(effectiveScope, params.tenantId, () =>
      this.loginInBoundary({ ...params, scope: effectiveScope }),
    );
  }

  /**
   * Login body executed inside the pre-auth boundary.
   *
   * @remarks
   * - Identity and credential lookup: Identity/PasswordCredential are
   *   scope-agnostic tables (no RLS — see RLS-30).
   * - Account resolution goes through the SECURITY DEFINER bootstrap
   *   function `app.lookup_auth_account` — anonymous callers get no
   *   table-level SELECT on Account, so IAM records cannot be enumerated.
   */
  private async loginInBoundary(params: {
    email: string;
    password: string;
    scope: string;
    tenantId?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthResponse | MfaChallengeResponse> {
    try {
      const effectiveScope = params.scope;
      // Login is email-first for tenant scope: a missing tenant context is
      // inferred from membership by app.lookup_auth_account rather than
      // rejected. Explicit tenant context, when supplied, is still validated.
      if (effectiveScope !== 'tenant' || params.tenantId) {
        this.validateScopeContext(effectiveScope, params.tenantId);
      }

      // Find identity with credentials
      const identity = await this.prisma.db.identity.findUnique({
        where: { email: params.email },
        include: {
          passwordCredentials: true,
        },
      });

      if (!identity || identity.passwordCredentials.length === 0) {
        // Equalize verification cost before the failure path: skipping the
        // argon2 verify would let timing distinguish "identity does not
        // exist" from "wrong password".
        await this.passwordService
          .verifyPassword(params.password, LOGIN_TIMING_EQUALIZER_HASH)
          .catch(() => undefined);
        await this.auditService.recordAuthFailure({
          identityId: identity?.id,
          eventType: 'login_failure',
          scope: effectiveScope,
          tenantId: params.tenantId,
          failureReason: 'Invalid credentials',
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
        throw new UnauthorizedException('Invalid credentials');
      }

      // Find account for scope via the bootstrap lookup function
      const accounts = await this.prisma.db.$queryRaw<
        Array<{
          id: string;
          identityId: string;
          scopeCode: string;
          tenantId: string | null;
          accountStatusCode: string;
          createdAt: Date;
          updatedAt: Date;
        }>
      >`
        SELECT * FROM app.lookup_auth_account(
          ${identity.id},
          ${effectiveScope},
          ${params.tenantId || null}::TEXT
        )
      `;
      const account = accounts[0] ?? null;

      if (!account) {
        await this.passwordService
          .verifyPassword(params.password, LOGIN_TIMING_EQUALIZER_HASH)
          .catch(() => undefined);
        await this.auditService.recordAuthFailure({
          identityId: identity.id,
          eventType: 'login_failure',
          scope: effectiveScope,
          tenantId: params.tenantId,
          failureReason: 'No account found for this scope',
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
        throw new UnauthorizedException('Invalid credentials');
      }

      // Convert to domain models
      const identityModel: IdentityModel = {
        id: identity.id as string,
        email: identity.email,
        lifecycleStatusCode: identity.lifecycleStatusCode as
          | 'active'
          | 'suspended'
          | 'deactivated'
          | 'terminated',
        createdAt: identity.createdAt,
        updatedAt: identity.updatedAt,
      };

      const accountModel: AccountModel = {
        id: account.id as string,
        identityId: account.identityId,
        scopeCode: account.scopeCode as Scope,
        tenantId: account.tenantId || undefined,
        accountStatusCode: account.accountStatusCode as 'active' | 'suspended' | 'closed',
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,
      };

      // Use domain service for authentication
      const authResult = await this.domainAuthService.authenticate(
        params.email,
        params.password,
        identityModel,
        accountModel,
        identity.passwordCredentials[0]!.passwordHash,
      );

      // Password verified. An enabled MFA enrollment defers session
      // issuance until the second factor is proven via /auth/mfa/verify.
      const mfaEnrollment = await this.prisma.db.mfaEnrollment.findUnique({
        where: { identityId: identity.id },
      });
      if (mfaEnrollment?.status === 'enabled') {
        const ticket = await new SignJWT({
          sub: identity.id,
          account_id: account.id,
          scope: account.scopeCode,
          tenant_id: account.tenantId ?? undefined,
          type: 'mfa_challenge',
        })
          .setProtectedHeader({ alg: 'HS256' })
          .setIssuer(this.jwtConfig.issuer)
          .setAudience('spareparts-api')
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(this.mfaTicketSecret);

        await this.auditService.recordAuthSuccess({
          identityId: identity.id,
          accountId: account.id,
          eventType: 'mfa_challenge',
          scope: effectiveScope,
          tenantId: params.tenantId,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });

        return { mfaRequired: true, mfaTicket: ticket, expiresIn: 300 };
      }

      // Create session record bound to the issued refresh-token family.
      // expiresAt tracks the refresh-token lifetime (7 days), not the
      // access-token lifetime returned by the domain session descriptor.
      await this.prisma.db.$executeRaw`
        SELECT * FROM app.insert_auth_session(
          ${authResult.session.id},
          ${authResult.session.identityId},
          ${authResult.session.accountId},
          ${authResult.session.scope},
          ${authResult.session.tenantId || null}::TEXT,
          ${authResult.tokenFamily},
          ${new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}::TIMESTAMP
        )
      `;

      // Record successful login
      await this.auditService.recordAuthSuccess({
        identityId: identity.id,
        accountId: account.id,
        eventType: 'login_success',
        scope: effectiveScope,
        tenantId: params.tenantId,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });

      this.logger.log(`Identity authenticated: ${identity.id}`);

      return this.mapDomainResultToResponse(authResult, {
        mustChangePassword: identity.passwordCredentials[0]!.mustChange,
        emailVerified: identity.emailVerifiedAt !== null,
      });
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }

      this.logger.error('Login failed:', error);
      await this.auditService.recordAuthFailure({
        eventType: 'login_failure',
        failureReason: 'Login failed',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });

      throw new UnauthorizedException('Invalid credentials');
    }
  }

  /**
   * Completes an MFA-challenged sign-in.
   *
   * @remarks
   * The challenge ticket proves the password already verified; this step
   * only checks the second factor (TOTP or an unused recovery code) before
   * issuing the real session tokens. Recovery codes are hash-compared and
   * marked consumed, never stored or returned in plaintext after issuance.
   */
  async verifyMfa(params: {
    mfaTicket: string;
    code: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthResponse> {
    let claims: { sub?: string; account_id?: string; scope?: string; tenant_id?: string };
    try {
      const { payload } = await jwtVerify(params.mfaTicket, this.mfaTicketSecret, {
        issuer: this.jwtConfig.issuer,
        audience: 'spareparts-api',
      });
      if (payload.type !== 'mfa_challenge') throw new Error('bad ticket');
      claims = payload as typeof claims;
    } catch {
      throw new UnauthorizedException('Invalid or expired challenge');
    }
    if (!claims.sub || !claims.account_id || !claims.scope) {
      throw new UnauthorizedException('Invalid or expired challenge');
    }

    return await AuthContextManager.withPreAuthContext(claims.scope, claims.tenant_id, () =>
      this.verifyMfaInBoundary({ claims, ...params }),
    );
  }

  private async verifyMfaInBoundary(params: {
    claims: { sub?: string; account_id?: string; scope?: string; tenant_id?: string };
    mfaTicket: string;
    code: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthResponse> {
    const { claims } = params;
    const identityId = claims.sub!;
    const scope = claims.scope!;

    const fail = async (reason: string): Promise<never> => {
      await this.auditService.recordAuthFailure({
        identityId,
        eventType: 'mfa_failure',
        scope,
        tenantId: claims.tenant_id,
        failureReason: reason,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });
      throw new UnauthorizedException('Invalid verification code');
    };

    const enrollment = await this.prisma.db.mfaEnrollment.findUnique({
      where: { identityId },
    });
    if (!enrollment || enrollment.status !== 'enabled') {
      return fail('No active MFA enrollment');
    }

    let verified = verifyTotp(params.code, enrollment.secret);

    if (!verified) {
      // Fall back to single-use recovery codes (hash-compared).
      const codes = await this.prisma.db.mfaRecoveryCode.findMany({
        where: { identityId, usedAt: null },
      });
      for (const code of codes) {
        if (await this.passwordService.verifyPassword(params.code.trim(), code.codeHash)) {
          verified = true;
          await this.prisma.db.mfaRecoveryCode.update({
            where: { id: code.id },
            data: { usedAt: new Date() },
          });
          break;
        }
      }
    }
    if (!verified) return fail('Invalid verification code');

    const identity = await this.prisma.db.identity.findUnique({
      where: { id: identityId },
      include: { passwordCredentials: true },
    });
    if (!identity) return fail('Identity unavailable');

    const tokenService = this.domainAuthService['tokenService'];
    const tokenFamily = generateULID();
    const tokenPayload = {
      identityId,
      accountId: claims.account_id!,
      scope: scope as Scope,
      tenantId: claims.tenant_id,
    };
    const accessToken = await tokenService.generateAccessToken({ ...tokenPayload, tokenFamily });
    const refreshToken = await tokenService.generateRefreshToken(tokenPayload, tokenFamily);

    const sessionId = generateULID();
    await this.prisma.db.$executeRaw`
      SELECT * FROM app.insert_auth_session(
        ${sessionId},
        ${identityId},
        ${claims.account_id!},
        ${scope},
        ${claims.tenant_id || null}::TEXT,
        ${tokenFamily},
        ${new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}::TIMESTAMP
      )
    `;

    for (const eventType of ['mfa_verify', 'login_success'] as const) {
      await this.auditService.recordAuthSuccess({
        identityId,
        accountId: claims.account_id,
        eventType,
        scope,
        tenantId: claims.tenant_id,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });
    }

    this.logger.log(`Identity MFA-verified: ${identityId}`);

    return this.mapDomainResultToResponse(
      {
        accessToken,
        refreshToken,
        tokenFamily,
        session: {
          id: sessionId,
          identityId,
          accountId: claims.account_id!,
          scope: scope as Scope,
          tenantId: claims.tenant_id,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      },
      {
        mustChangePassword: identity.passwordCredentials[0]?.mustChange ?? false,
        emailVerified: identity.emailVerifiedAt !== null,
      },
    );
  }

  /**
   * Completes staff invitation acceptance: the invitee sets their own password.
   *
   * @remarks
   * The raw bearer token arrives from the acceptance link; only its SHA-256
   * hash is compared. Consumed and expired tokens fail closed, and the
   * credential is created with `mustChange=false` since the invitee chose it.
   */
  async acceptInvite(params: {
    token: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ accepted: true }> {
    return await AuthContextManager.withPreAuthContext('platform', undefined, () =>
      this.acceptInviteInBoundary(params),
    );
  }

  private async acceptInviteInBoundary(params: {
    token: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ accepted: true }> {
    const tokenHash = createHash('sha256').update(params.token).digest('hex');
    const invite = await this.prisma.db.staffInvitationToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        identityId: true,
        accountId: true,
        expiresAt: true,
        usedAt: true,
      },
    });
    if (!invite || invite.usedAt !== null || invite.expiresAt <= new Date()) {
      throw new UnauthorizedException('The invitation link is invalid or has expired');
    }

    const credential = await this.passwordService.hashPassword(params.password);
    try {
      await this.prisma.db.passwordCredential.create({
        data: {
          identityId: invite.identityId,
          passwordHash: credential.hash,
          algorithm: 'argon2id',
          mustChange: false,
        },
      });
    } catch {
      // Concurrent acceptance: the credential already exists.
      throw new UnauthorizedException('The invitation link has already been used');
    }
    await this.prisma.db.staffInvitationToken.update({
      where: { id: invite.id },
      data: { usedAt: new Date() },
    });
    await this.auditService.recordAuthSuccess({
      identityId: invite.identityId,
      accountId: invite.accountId,
      eventType: 'invite_accept',
      scope: 'platform',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
    return { accepted: true };
  }

  /** Requests a customer password reset without confirming whether the email exists. */
  async requestPasswordReset(params: {
    email: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ accepted: true }> {
    const prepared = await AuthContextManager.withPreAuthContext(
      'customer',
      undefined,
      async () => {
        const identity = await this.prisma.db.identity.findUnique({
          where: { email: params.email },
          select: { id: true, email: true },
        });
        if (!identity) return null;
        const accounts = await this.prisma.db.$queryRaw<
          Array<{ id: string; accountStatusCode: string }>
        >`
          SELECT * FROM app.lookup_auth_account(${identity.id}, 'customer', NULL::TEXT)
        `;
        const account = accounts[0];
        if (!account || account.accountStatusCode !== 'active') return null;

        const token = randomBytes(32).toString('base64url');
        const tokenHash = createHash('sha256').update(token).digest('hex');
        await this.prisma.db.passwordResetToken.updateMany({
          where: { identityId: identity.id, usedAt: null },
          data: { usedAt: new Date() },
        });
        await this.prisma.db.passwordResetToken.create({
          data: {
            id: generateULID(),
            tokenHash,
            identityId: identity.id,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          },
        });
        await this.auditService.recordAuthSuccess({
          identityId: identity.id,
          accountId: account.id,
          eventType: 'password_reset_request',
          scope: 'customer',
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
        return { token, email: identity.email };
      },
    );

    if (prepared && this.mailService) {
      const baseUrl = (process.env.STOREFRONT_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
      const resetUrl = `${baseUrl}/account/reset-password?token=${encodeURIComponent(prepared.token)}`;
      await AuthContextManager.withPreAuthContext('customer', undefined, async () => {
        await this.mailService?.send({
          template: 'password_reset',
          message: {
            to: prepared.email,
            subject: 'Reset your Spareparts password',
            text: [
              'We received a request to reset your Spareparts password.',
              '',
              `Open this link to choose a new password: ${resetUrl}`,
              '',
              'The link works once and expires in 1 hour. If you did not request this, ignore this message.',
            ].join('\n'),
          },
        });
      });
    }
    return { accepted: true };
  }

  /** Completes a single-use customer password reset and revokes existing sessions. */
  async completePasswordReset(params: {
    token: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ success: true }> {
    return await AuthContextManager.withPreAuthContext('customer', undefined, async () => {
      const tokenHash = createHash('sha256').update(params.token).digest('hex');
      const resetToken = await this.prisma.db.passwordResetToken.findUnique({
        where: { tokenHash },
      });
      if (!resetToken || resetToken.usedAt !== null || resetToken.expiresAt <= new Date()) {
        throw new UnauthorizedException('The password reset link is invalid or has expired');
      }

      const credential = await this.prisma.db.passwordCredential.findUnique({
        where: { identityId: resetToken.identityId },
      });
      if (!credential)
        throw new UnauthorizedException('The password reset link is invalid or has expired');

      const history = await this.prisma.db.passwordHistory.findMany({
        where: { identityId: resetToken.identityId },
        orderBy: { createdAt: 'desc' },
        take: 12,
        select: { passwordHash: true },
      });
      const reused =
        (await this.passwordService.verifyPassword(params.password, credential.passwordHash)) ||
        (
          await Promise.all(
            history.map((entry) =>
              this.passwordService.verifyPassword(params.password, entry.passwordHash),
            ),
          )
        ).some(Boolean);
      if (reused) {
        throw new BadRequestException(
          'The new password was used previously. Choose a different password.',
        );
      }

      const next = await this.passwordService.hashPassword(params.password);
      await this.prisma.db.$transaction(async (tx) => {
        await tx.passwordHistory.create({
          data: {
            id: generateULID(),
            identityId: resetToken.identityId,
            passwordHash: credential.passwordHash,
          },
        });
        await tx.passwordCredential.update({
          where: { identityId: resetToken.identityId },
          data: { passwordHash: next.hash, mustChange: false, lastChangedAt: new Date() },
        });
        await tx.$executeRaw`SELECT app.revoke_sessions_by_reset_token(${tokenHash})`;
        const consumed = await tx.passwordResetToken.updateMany({
          where: { id: resetToken.id, usedAt: null },
          data: { usedAt: new Date() },
        });
        if (consumed.count !== 1) {
          throw new UnauthorizedException('The password reset link is invalid or has expired');
        }
      });

      await this.auditService.recordAuthSuccess({
        identityId: resetToken.identityId,
        eventType: 'password_reset_complete',
        scope: 'customer',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });
      return { success: true };
    });
  }

  /**
   * Sends another verification link to the authenticated customer when needed.
   *
   * @remarks
   * This endpoint is authenticated rather than email-based, so it cannot be
   * used to enumerate or spam arbitrary customer addresses. The database
   * function additionally proves that the ambient customer account owns the
   * identity before a token hash is issued.
   */
  async resendEmailVerification(params: {
    auth: { accountId: string; identityId: string; scope: string };
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ accepted: true; emailVerified: boolean }> {
    if (params.auth.scope !== 'customer') {
      throw new ForbiddenException('Email verification resend is only available to customers');
    }

    const identity = await this.prisma.db.identity.findUnique({
      where: { id: params.auth.identityId },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (!identity) throw new UnauthorizedException('Invalid credentials');
    if (identity.emailVerifiedAt !== null) {
      return { accepted: true, emailVerified: true };
    }

    const verification = await this.issueEmailVerificationToken({
      identityId: identity.id,
      accountId: params.auth.accountId,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
    const delivery = await this.sendEmailVerificationEmail({
      email: identity.email,
      token: verification.token,
    });
    if (delivery !== 'queued') {
      throw new ServiceUnavailableException(
        'Verification email delivery is temporarily unavailable. Try again later.',
      );
    }
    return { accepted: true, emailVerified: false };
  }

  /** Completes customer email verification using the single-use emailed bearer token. */
  async confirmEmailVerification(params: {
    token: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ verified: true }> {
    return await AuthContextManager.withPreAuthContext('customer', undefined, async () => {
      const tokenHash = createHash('sha256').update(params.token).digest('hex');
      const consumed = await this.prisma.db.$queryRaw<Array<{ identity_id: string }>>`
        SELECT * FROM app.consume_email_verification_token(${tokenHash})
      `;
      const row = consumed[0];
      if (!row) {
        throw new UnauthorizedException('The email verification link is invalid or has expired');
      }

      const accounts = await this.prisma.db.$queryRaw<Array<{ id: string }>>`
        SELECT * FROM app.lookup_auth_account(${row.identity_id}, 'customer', NULL::TEXT)
      `;
      await this.auditService.recordAuthSuccess({
        identityId: row.identity_id,
        accountId: accounts[0]?.id,
        eventType: 'email_verification_complete',
        scope: 'customer',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });
      return { verified: true };
    });
  }

  /**
   * Creates a superseding single-use verification token hash and records issuance.
   *
   * @remarks
   * The raw bearer token exists only in memory and in the outbound message.
   * PostgreSQL receives only its SHA-256 digest through the narrow bootstrap
   * function, which also validates the caller boundary and supersedes older
   * outstanding links atomically.
   */
  private async issueEmailVerificationToken(params: {
    identityId: string;
    accountId: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ token: string }> {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);

    await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as {
        $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
      };
      await tx.$executeRaw`
        SELECT app.issue_email_verification_token(
          ${generateULID()},
          ${tokenHash},
          ${params.identityId},
          ${expiresAt}::TIMESTAMPTZ
        )
      `;
    });

    await this.auditService.recordAuthSuccess({
      identityId: params.identityId,
      accountId: params.accountId,
      eventType: 'email_verification_request',
      scope: 'customer',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
    return { token };
  }

  /** Composes and sends the customer verification email through the shared mail boundary. */
  private async sendEmailVerificationEmail(params: {
    email: string;
    token: string;
  }): Promise<'queued' | 'failed' | 'unavailable'> {
    if (!this.mailService) return 'unavailable';
    const baseUrl = (process.env.STOREFRONT_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
    const verifyUrl = `${baseUrl}/account/verify-email?token=${encodeURIComponent(params.token)}`;
    const result = await this.mailService.send({
      template: 'email_verification',
      message: {
        to: params.email,
        subject: 'Verify your Spareparts email',
        text: [
          'Verify the email address for your Spareparts account.',
          '',
          `Open this link and choose Verify email to confirm your address: ${verifyUrl}`,
          '',
          'The link expires in 24 hours. If you did not request this link, ignore this message.',
        ].join('\n'),
      },
    });
    return result.status;
  }

  /**
   * Returns the account's durable role and permission grants for token validation.
   *
   * @param accountId - Verified account identifier from a validated access token.
   * @returns Stable role and permission codes attached to the authenticated account.
   */
  async getAuthorizationContext(
    accountId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<{
    roles: string[];
    permissions: string[];
  }> {
    const db = tx ?? this.prisma.db;
    const assignments = await db.accountRole.findMany({
      where: { accountId },
      select: {
        role: {
          select: {
            code: true,
            rolePermissions: {
              select: {
                permission: { select: { code: true } },
              },
            },
          },
        },
      },
    });

    const roles = assignments.map((assignment) => assignment.role.code);
    const permissions = [
      ...new Set(
        assignments.flatMap((assignment) =>
          assignment.role.rolePermissions.map((grant) => grant.permission.code),
        ),
      ),
    ];

    return { roles, permissions };
  }

  /**
   * Refreshes access and refresh tokens.
   *
   * @param params - Refresh token parameters
   * @returns Authentication response with rotated tokens
   *
   * @throws UnauthorizedException - When refresh token is invalid
   *
   * @remarks
   * - Uses domain service for token rotation
   * - Creates new session record
   * - Revokes old session
   */
  async refreshToken(params: {
    refreshToken: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthResponse> {
    // Validate the refresh token first — pure crypto, no data access.
    // Signature/structure failures are authentication failures (401),
    // never internal errors.
    let tokenPayload: {
      identityId: string;
      accountId: string;
      scope: string;
      tenantId?: string;
      tokenFamily: string;
    };
    try {
      tokenPayload = await this.domainAuthService['tokenService'].validateRefreshToken(
        params.refreshToken,
      );
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    return await AuthContextManager.withPreAuthContext(
      tokenPayload.scope,
      tokenPayload.tenantId,
      async () => {
        try {
          return await this.refreshTokenInBoundary(params, tokenPayload);
        } catch (error) {
          // Concurrent-rotation convergence: when two rotations overlap, the
          // younger one legitimately retires this attempt's successor before
          // this attempt reaches its own revocation step. The rotation's
          // tokens were never delivered, so retrying the same credential is
          // safe — the retry resolves through the rotation grace path and
          // converges on the surviving chain. Bounded to exactly one retry;
          // every other failure remains terminal.
          const message = error instanceof Error ? error.message : String(error);
          if (!message.includes('successor session not found or not active')) {
            throw error;
          }
          this.logger.warn('Refresh rotation lost a concurrent race, retrying once');
          return await this.refreshTokenInBoundary(params, tokenPayload);
        }
      },
    );
  }

  /**
   * Refresh body executed inside the pre-auth boundary.
   *
   * @remarks
   * - Session resolution and revocation go through SECURITY DEFINER
   *   bootstrap functions — anonymous callers get no table-level SELECT
   *   or UPDATE on Session.
   */
  private async refreshTokenInBoundary(
    params: {
      refreshToken: string;
      ipAddress?: string;
      userAgent?: string;
    },
    tokenPayload: {
      identityId: string;
      accountId: string;
      scope: string;
      tenantId?: string;
      tokenFamily: string;
    },
  ): Promise<AuthResponse> {
    try {
      // Find the current session via the bootstrap lookup function
      const sessions = await this.prisma.db.$queryRaw<
        Array<{
          id: string;
          identityId: string;
          accountId: string;
          scopeCode: string;
          tenantId: string | null;
          createdAt: Date;
          expiresAt: Date;
          revokedAt: Date | null;
          revokedReasonCode: string | null;
        }>
      >`
        SELECT * FROM app.get_auth_session(${tokenPayload.tokenFamily})
      `;
      const currentSession = sessions[0] ?? null;

      // Session must exist, match the token's identity, and be unexpired.
      const sessionIsUsable =
        currentSession &&
        currentSession.identityId === tokenPayload.identityId &&
        currentSession.expiresAt > new Date();

      if (!sessionIsUsable) {
        throw new UnauthorizedException('Invalid or expired refresh token');
      }

      // A revoked session is normally terminal for its token. The single
      // exception is a refresh-rotation race: the session was revoked by the
      // rotation function moments ago AND a newer active session exists.
      // Security revocations such as logout and password reset are always final.
      let isRaceCondition = false;
      if (currentSession.revokedAt) {
        const rotationRevocation = currentSession.revokedReasonCode === 'token_rotation';
        const recentlyRevoked = Date.now() - currentSession.revokedAt.getTime() < 30000;
        const successor = await this.prisma.db.$queryRaw<
          [{ has_active_successor_session: boolean }]
        >`
          SELECT app.has_active_successor_session(
            ${currentSession.identityId},
            ${currentSession.accountId},
            ${currentSession.createdAt}::TIMESTAMP
          ) AS has_active_successor_session
        `;

        if (
          !rotationRevocation ||
          !recentlyRevoked ||
          !successor[0]?.has_active_successor_session
        ) {
          throw new UnauthorizedException('Invalid or expired refresh token');
        }

        isRaceCondition = true;
        this.logger.warn('Refresh token race condition detected, allowing retry', {
          sessionId: currentSession.id,
          revokedAt: currentSession.revokedAt,
          timeSinceRevocation: Date.now() - currentSession.revokedAt.getTime(),
        });
      }

      // Use domain service for token rotation with proper family
      const authResult = await this.domainAuthService.rotateRefreshToken(
        params.refreshToken,
        tokenPayload.tokenFamily,
      );

      // Create new session record bound to the rotated refresh-token family
      // via the bootstrap function (validates scope/tenant vs the account).
      const inserted = await this.prisma.db.$queryRaw<Array<{ id: string }>>`
        SELECT * FROM app.insert_auth_session(
          ${authResult.session.id},
          ${authResult.session.identityId},
          ${authResult.session.accountId},
          ${authResult.session.scope},
          ${authResult.session.tenantId || null}::TEXT,
          ${authResult.tokenFamily},
          ${new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}::TIMESTAMP
        )
      `;
      const session = { id: inserted[0]?.id ?? authResult.session.id };

      // Revoke old sessions via the bootstrap revocation function. The
      // function derives identity/account from the successor session row —
      // callers cannot name an arbitrary victim.
      if (!isRaceCondition) {
        await this.prisma.db.$executeRaw`
          SELECT app.revoke_auth_sessions(${authResult.session.id})
        `;
      } else {
        // Race condition - we're in grace period, so the old session is already revoked
        this.logger.log('Skipping session revocation due to race condition grace period', {
          newSessionId: session.id,
          oldSessionId: currentSession.id,
        });
      }

      // Record successful refresh
      await this.auditService.recordAuthSuccess({
        identityId: authResult.session.identityId,
        accountId: authResult.session.accountId,
        eventType: 'refresh_success',
        scope: authResult.session.scope,
        tenantId: authResult.session.tenantId,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });

      this.logger.log(`Token refreshed for identity: ${authResult.session.identityId}`);

      const identity = await this.prisma.db.identity.findUnique({
        where: { id: authResult.session.identityId },
        select: { emailVerifiedAt: true },
      });
      return this.mapDomainResultToResponse(authResult, {
        emailVerified: identity?.emailVerifiedAt != null,
      });
    } catch (error) {
      this.logger.error('Token refresh failed:', error);

      // A concurrent-rotation revocation conflict must reach the caller
      // unwrapped so the bounded retry can recognize it; it is not an
      // authentication failure and must not be audited as one.
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('successor session not found or not active')) {
        throw error;
      }

      await this.auditService.recordAuthFailure({
        eventType: 'refresh_failure',
        failureReason: 'Token refresh failed',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });

      // Definitive authentication failures (invalid, expired, or revoked
      // credentials) keep their distinct message so transport layers can
      // tell terminal rejections apart from transient infrastructure
      // failures, which remain collapsed behind the generic message.
      if (error instanceof UnauthorizedException) {
        throw error;
      }

      throw new UnauthorizedException('Token refresh failed');
    }
  }

  /**
   * Logs out by revoking the session.
   *
   * @param params - Logout parameters
   *
   * @remarks
   * - Revokes session in database
   * - Records logout for audit trail
   * - Graceful handling of invalid tokens
   */
  async logout(params: {
    refreshToken: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<void> {
    // Validate the refresh token first — pure crypto, no data access.
    let tokenPayload: {
      identityId: string;
      accountId: string;
      scope: string;
      tenantId?: string;
      tokenFamily: string;
    };
    try {
      tokenPayload = await this.domainAuthService['tokenService'].validateRefreshToken(
        params.refreshToken,
      );
    } catch (error) {
      // Invalid token — logout stays a no-op (graceful by contract).
      this.logger.warn('Logout called with invalid refresh token', error);
      return;
    }

    await AuthContextManager.withPreAuthContext(tokenPayload.scope, tokenPayload.tenantId, () =>
      this.logoutInBoundary(params, tokenPayload),
    );
  }

  /**
   * Logout body executed inside the pre-auth boundary.
   *
   * @remarks
   * - Session revocation goes through the SECURITY DEFINER bootstrap
   *   function `app.revoke_sessions_by_identity`.
   */
  private async logoutInBoundary(
    params: {
      refreshToken: string;
      ipAddress?: string;
      userAgent?: string;
    },
    tokenPayload: {
      identityId: string;
      accountId: string;
      scope: string;
      tenantId?: string;
      tokenFamily: string;
    },
  ): Promise<void> {
    try {
      // Revoke all active sessions for the identity that owns this token
      // family — the function resolves the identity itself.
      await this.prisma.db.$executeRaw`
        SELECT app.revoke_sessions_by_token_family(${tokenPayload.tokenFamily})
      `;

      // Record logout
      await this.auditService.recordLogout({
        identityId: tokenPayload.identityId,
        accountId: tokenPayload.accountId,
        scope: tokenPayload.scope,
        tenantId: tokenPayload.tenantId,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });

      this.logger.log(`Identity logged out: ${tokenPayload.identityId}`);
    } catch (error) {
      this.logger.warn('Logout error (token may be invalid):', error);
    }
  }

  /**
   * Maps domain authentication result to API response.
   *
   * @param result - Domain authentication result
   * @returns API response format
   */
  /**
   * Returns whether the identity's credential is flagged for forced change.
   *
   * @param identityId - Verified identity identifier from the auth context.
   * @returns The credential's forced-change flag, false when absent.
   */
  async getMustChangePassword(identityId: string): Promise<boolean> {
    const credential = await this.prisma.db.passwordCredential.findUnique({
      where: { identityId },
      select: { mustChange: true },
    });
    return credential?.mustChange ?? false;
  }

  /** Returns the authenticated identity's email address and whether it is verified. */
  async getEmailStatus(
    identityId: string,
  ): Promise<{ email: string | null; emailVerified: boolean }> {
    const identity = await this.prisma.db.identity.findUnique({
      where: { id: identityId },
      select: { email: true, emailVerifiedAt: true },
    });
    return { email: identity?.email ?? null, emailVerified: identity?.emailVerifiedAt != null };
  }

  /**
   * Reports whether the account must enroll in MFA before normal use.
   *
   * @remarks
   * Accounts holding any action (`act:*`) platform permission are required to
   * enroll in TOTP MFA. Read-only accounts are exempt. Returns false for
   * already-enabled enrollments so the flag clears automatically.
   *
   * @param identityId - Verified identity identifier from the access token.
   * @param permissions - Resolved platform permission codes for the account.
   */
  async getMustEnrollMfa(identityId: string, permissions: readonly string[]): Promise<boolean> {
    if (!permissions.some((permission) => permission.startsWith('act:'))) {
      return false;
    }
    const enrollment = await this.prisma.db.mfaEnrollment.findUnique({
      where: { identityId },
      select: { status: true },
    });
    return enrollment?.status !== 'enabled';
  }

  /**
   * Whether a platform staff account must complete its profile before access.
   *
   * @remarks
   * First and last name are the required minimum — they make staff
   * identifiable in the directory and audit trail. The flag clears as soon
   * as both are set, so the forced setup is a one-time onboarding step.
   */
  async getMustCompleteProfile(accountId: string): Promise<boolean> {
    const profile = await this.prisma.db.staffProfile.findUnique({
      where: { accountId },
      select: { firstName: true, lastName: true },
    });
    return !(profile?.firstName?.trim() && profile?.lastName?.trim());
  }

  /**
   * Changes the authenticated identity's password.
   *
   * @remarks
   * - Requires the current password as a step-up check.
   * - Rejects reuse of the current or any previous password hash (history is
   *   stored as hashes only, never plaintext).
   * - Clears the administrative forced-change flag and revokes the account's
   *   other active sessions so stolen sessions die with the old credential.
   */
  async changePassword(params: {
    auth: { accountId: string; identityId: string; scope: string };
    currentPassword: string;
    newPassword: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ success: true }> {
    const credential = await this.prisma.db.passwordCredential.findUnique({
      where: { identityId: params.auth.identityId },
    });
    if (!credential) throw new UnauthorizedException('Invalid credentials');

    const currentValid = await this.passwordService.verifyPassword(
      params.currentPassword,
      credential.passwordHash,
    );
    if (!currentValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const history = await this.prisma.db.passwordHistory.findMany({
      where: { identityId: params.auth.identityId },
      orderBy: { createdAt: 'desc' },
      take: 12,
      select: { passwordHash: true },
    });
    const reused =
      (await this.passwordService.verifyPassword(params.newPassword, credential.passwordHash)) ||
      (
        await Promise.all(
          history.map((entry) =>
            this.passwordService.verifyPassword(params.newPassword, entry.passwordHash),
          ),
        )
      ).some(Boolean);
    if (reused) {
      throw new BadRequestException(
        'The new password was used previously. Choose a different password.',
      );
    }

    const next = await this.passwordService.hashPassword(params.newPassword);
    await this.prisma.db.$transaction(async (tx) => {
      await tx.passwordHistory.create({
        data: {
          id: generateULID(),
          identityId: params.auth.identityId,
          passwordHash: credential.passwordHash,
        },
      });
      await tx.passwordCredential.update({
        where: { identityId: params.auth.identityId },
        data: {
          passwordHash: next.hash,
          mustChange: false,
          lastChangedAt: new Date(),
        },
      });
      // Revoke every active session on this account, including the current
      // one: a password change invalidates all sessions and the client signs
      // the user out, matching session-revocation semantics elsewhere.
      await tx.session.updateMany({
        where: { accountId: params.auth.accountId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReasonCode: 'password_change' },
      });
    });

    await this.auditService.recordAuthSuccess({
      identityId: params.auth.identityId,
      accountId: params.auth.accountId,
      eventType: 'password_change',
      scope: params.auth.scope,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return { success: true };
  }

  private mapDomainResultToResponse(
    result: AuthenticationResult,
    options: { mustChangePassword?: boolean; emailVerified?: boolean } = {},
  ): AuthResponse {
    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      tokenType: 'Bearer',
      expiresIn: 900, // 15 minutes
      refreshExpires: 604800, // 7 days
      user: {
        identityId: result.session.identityId,
        accountId: result.session.accountId,
        sessionId: result.session.id,
        scopeCode: result.session.scope,
        tenantId: result.session.tenantId,
        ...(options.mustChangePassword !== undefined
          ? { mustChangePassword: options.mustChangePassword }
          : {}),
        ...(options.emailVerified !== undefined ? { emailVerified: options.emailVerified } : {}),
      },
    };
  }

  /**
   * Validates scope and tenant context compatibility.
   *
   * @param scope - The scope being validated
   * @param tenantId - The tenant context
   *
   * @throws UnauthorizedException - When scope and context are incompatible
   */
  private validateScopeContext(scope: string, tenantId?: string): void {
    switch (scope) {
      case 'platform':
        if (tenantId) {
          throw new UnauthorizedException('Platform scope cannot have tenant context');
        }
        break;
      case 'tenant':
        if (!tenantId) {
          throw new UnauthorizedException('Tenant scope requires tenant context');
        }
        break;
      case 'customer':
        // Customer scope can operate with or without tenant context
        break;
      default:
        throw new UnauthorizedException('Invalid scope');
    }
  }

  /**
   * Enforces the self-registration boundary.
   *
   * @param scope - The scope requested on registration
   * @param tenantId - The tenant context requested
   *
   * @throws UnauthorizedException - When registration requests a
   *   non-customer scope or a tenant binding
   *
   * @remarks
   * - Anonymous self-registration may only create platform-wide customer
   *   accounts. Platform and tenant accounts are created exclusively by
   *   privileged provisioning flows (staff invites, tenant onboarding),
   *   never through the public registration boundary. This mirrors the
   *   `account_bootstrap_insert` RLS policy.
   */
  private validateSelfRegistrationScope(scope: string, tenantId?: string): void {
    if (scope !== 'customer' || tenantId) {
      throw new UnauthorizedException('Self-registration is only available for customer accounts');
    }
  }
}
