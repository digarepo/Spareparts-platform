import { Injectable, UnauthorizedException, ConflictException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthContextManager } from '../prisma/auth-context.extension';
import { AuditService } from './audit.service';
import {
  AuthService as DomainAuthService,
  AuthenticationResult,
} from '../../../../domains/iam/auth/auth.functions';
import { IdentityModel, AccountModel } from '../../../../domains/iam/models';
import { canIdentityAuthenticate, canAccountAuthenticate } from '../../../../domains/iam/models';
import { generateULID } from '@spareparts/contracts';
import { jwtConfigFromEnv } from '../infrastructure/jwt-config';
import type { AuthResponse } from '@spareparts/contracts/iam';
import type { PasswordAuthRequest } from '@spareparts/contracts/iam';
import type { Scope } from '@spareparts/contracts';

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

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {
    this.domainAuthService = new DomainAuthService(jwtConfigFromEnv());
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
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthResponse> {
    return await AuthContextManager.withPreAuthContext(params.scope, params.tenantId, () =>
      this.registerInBoundary(params),
    );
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
        throw new ConflictException('Email already registered');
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
          ${accountId}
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

      this.logger.log(`Identity registered: ${identityId}`);

      return this.mapDomainResultToResponse(authResult);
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
  }): Promise<AuthResponse> {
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
  }): Promise<AuthResponse> {
    try {
      const effectiveScope = params.scope;
      this.validateScopeContext(effectiveScope, params.tenantId);

      // Find identity with credentials
      const identity = await this.prisma.db.identity.findUnique({
        where: { email: params.email },
        include: {
          passwordCredentials: true,
        },
      });

      if (!identity || identity.passwordCredentials.length === 0) {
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
        await this.auditService.recordAuthFailure({
          identityId: identity.id,
          eventType: 'login_failure',
          scope: effectiveScope,
          tenantId: params.tenantId,
          failureReason: 'No account found for this scope',
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
        throw new UnauthorizedException('No account found for this scope');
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

      return this.mapDomainResultToResponse(authResult);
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

      throw new UnauthorizedException('Login failed');
    }
  }

  /**
   * Returns the account's durable role and permission grants for token validation.
   *
   * @param accountId - Verified account identifier from a validated access token.
   * @returns Stable role and permission codes attached to the authenticated account.
   */
  async getAuthorizationContext(accountId: string): Promise<{
    roles: string[];
    permissions: string[];
  }> {
    const assignments = await this.prisma.db.accountRole.findMany({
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
      () => this.refreshTokenInBoundary(params, tokenPayload),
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
      // exception is a refresh-rotation race: the session was revoked moments
      // ago AND a newer active session exists (a concurrent refresh already
      // succeeded). Revocation without a successor — e.g. logout — is final.
      let isRaceCondition = false;
      if (currentSession.revokedAt) {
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

        if (!recentlyRevoked || !successor[0]?.has_active_successor_session) {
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

      return this.mapDomainResultToResponse(authResult);
    } catch (error) {
      this.logger.error('Token refresh failed:', error);
      await this.auditService.recordAuthFailure({
        eventType: 'refresh_failure',
        failureReason: 'Token refresh failed',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });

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
  private mapDomainResultToResponse(result: AuthenticationResult): AuthResponse {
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
