import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { decodeJwt } from 'jose';
import { TokenService } from '../../infrastructure/token.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContext, AuthContextManager } from '../../prisma/auth-context.extension';
import { extractCustomerAccessCookie } from '../customer-session-cookies';
import type { Request } from 'express';

/**
 * Reads the exp claim of an already-validated JWT as epoch milliseconds.
 * Never call this as a validation substitute; it only decodes.
 */
function accessTokenExpiryMs(token: string): number | null {
  try {
    const claims = decodeJwt(token);
    return typeof claims.exp === 'number' ? claims.exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Authentication guard for protecting endpoints.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** JWT validation and identity establishment
 * - **Invariants:** Identity-only, no authorization decisions
 * - **RLS Integration:** Sets database context for tenant isolation
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly tokenService: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Validates request authentication token.
   *
   * @param context - NestJS execution context
   * @returns True if authentication is valid
   *
   * @throws UnauthorizedException - When token is missing or invalid
   *
   * @remarks
   * - Extracts JWT from Authorization header
   * - Validates token using domain service
   * - Attaches authentication context to request
   * - Sets database context for RLS policies using Prisma extension
   */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { auth?: AuthContext; accessTokenExpiresAtMs?: number }>();
    const extracted = this.extractTokenFromRequest(request);

    if (!extracted) {
      throw new UnauthorizedException('Authentication token required');
    }

    try {
      // Validate token and extract payload
      const payload = await this.tokenService.validateAccessToken(extracted.token);

      // Cookie-held credentials are only ever issued to customer browser
      // sessions. A cookie presenting any other scope is a forgery or a
      // transport confusion and fails closed; bearer clients are unaffected.
      if (extracted.transport === 'cookie' && payload.scope !== 'customer') {
        throw new UnauthorizedException('Invalid or expired authentication token');
      }

      // Create auth context
      const authContext: AuthContext = {
        identityId: payload.identityId,
        accountId: payload.accountId,
        scope: payload.scope,
        tenantId: payload.tenantId,
      };

      // Immediate session revocation enforcement for staff scopes. Access
      // tokens are otherwise pure bearer JWTs: without this check a revoked
      // session's token would keep performing privileged operations for the
      // remainder of its 15-minute lifetime. Customer scope is excluded by
      // design: it carries no administrative capability, is the high-volume
      // surface, and its residual exposure stays bounded by the 15-minute
      // token lifetime. The family claim is
      // extracted from the already-verified JWT, never from caller input.
      // Tokens minted before this enforcement carried no family claim;
      // those remain valid only until their own expiry (a bounded
      // post-deployment window of at most one access-token lifetime) and
      // no new family-less token can be minted without the signing secret.
      if (
        (payload.scope === 'platform' || payload.scope === 'tenant') &&
        payload.tokenFamily
      ) {
        await AuthContextManager.withContext(authContext, async () => {
          await this.assertStaffSessionActive(payload.tokenFamily as string);
        });
      }

      // Non-secret expiry metadata: the token is already verified, so
      // decoding the payload here only surfaces its exp claim for clients
      // that schedule proactive refresh without reading credentials.
      const expiresAtMs = accessTokenExpiryMs(extracted.token);
      if (expiresAtMs !== null) request.accessTokenExpiresAtMs = expiresAtMs;

      // Attach authentication context to request
      request.auth = authContext;

      // Project the verified auth context into the legacy
      // `request.user` view consumed by orders/checkout handlers.
      // `sub` carries the account ID because those handlers treat it
      // as the customer/cart owner (Order.customerId = Account.id).
      request.user = {
        sub: authContext.accountId,
        identityId: authContext.identityId,
        accountId: authContext.accountId,
        scopes: [authContext.scope],
        tenantId: authContext.tenantId,
      };

      // Set database context using Prisma extension
      this.setDatabaseContext(authContext);

      return true;
    } catch (error) {
      throw new UnauthorizedException('Invalid or expired authentication token');
    }
  }

  /**
   * Verifies the session bound to a platform access token is still active.
   *
   * @remarks
   * The lookup goes through the SECURITY DEFINER bootstrap function because
   * the application role holds no table-level SELECT on sessions. Rotation
   * revocations are not security revocations: the session chain continues
   * through a successor, so a rotation-revoked access token remains valid
   * for its own short lifetime exactly as before. Every other revocation
   * reason (logout, password change/reset, MFA reset, administrative
   * revocation, reuse detection) terminates the token immediately. Lookup
   * failures fail closed.
   *
   * @param tokenFamily - Session family claim carried by the access token.
   */
  private async assertStaffSessionActive(tokenFamily: string): Promise<void> {
    let rows: Array<{ validate_session_token_family: boolean }>;
    try {
      rows = await this.prisma.db.$queryRaw<
        Array<{ validate_session_token_family: boolean }>
      >`
        SELECT app.validate_session_token_family(${tokenFamily})
      `;
    } catch {
      throw new UnauthorizedException('Invalid or expired authentication token');
    }
    if (rows[0]?.validate_session_token_family !== true) {
      throw new UnauthorizedException('Invalid or expired authentication token');
    }
  }

  /**
   * Extracts the access credential and its transport from the request.
   *
   * @param request - Express request object
   * @returns Token plus transport, or null when no credential is present
   *
   * @remarks
   * - The Authorization bearer transport always wins when present; a
   *   request cannot fall back to cookie authority once it claims bearer
   *   transport, so a malformed header cannot smuggle cookie authority past
   *   CSRF enforcement.
   * - Cookie extraction reads the HttpOnly customer session cookie issued
   *   by the cookie transport; the scope check in canActivate confines it
   *   to customer tokens.
   */
  private extractTokenFromRequest(
    request: Request,
  ): { token: string; transport: 'bearer' | 'cookie' } | null {
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return { token: authHeader.substring(7), transport: 'bearer' };
    }
    const cookieToken = extractCustomerAccessCookie(request);
    if (cookieToken) {
      return { token: cookieToken, transport: 'cookie' };
    }
    return null;
  }

  /**
   * Sets database context for RLS policies.
   *
   * @param authContext - Authentication context
   *
   * @remarks
   * - Uses Prisma extension with AsyncLocalStorage
   * - Ensures context isolation between requests
   * - Automatically applies to all subsequent queries
   * - No connection pollution issues
   */
  private setDatabaseContext(authContext: AuthContext): void {
    // Set context using Prisma extension
    this.prisma.setAuthContext(authContext);
  }
}

/**
 * Extension to make auth context available on requests.
 */
declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}
