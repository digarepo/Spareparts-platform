import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import type { Request } from 'express';
import { TokenService } from '../../infrastructure/token.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContext } from '../../prisma/auth-context.extension';
import { GuestSessionService } from './guest-session.service';
import { extractCustomerAccessCookie } from '../../auth/customer-session-cookies';

/**
 * Customer-context guard: establishes a customer request context from
 * either a customer-scope JWT or a guest cart-session token.
 *
 * @remarks
 * - **Scope:** customer cart/checkout endpoints.
 * - **Authority:** JWT (customer scope) OR `x-cart-session` possession
 *   token resolved through the guest-session bootstrap function.
 * - **Invariants:** tenant/platform JWTs are rejected (403); an
 *   unresolvable session token is a 401; a resolved guest yields a
 *   customer context whose `accountId` is the synthetic `guest:<id>` —
 *   RLS then confines every downstream query to that guest's own
 *   carts/orders. The token cannot authenticate as an Account and cannot
 *   reach any other customer context.
 * - **Identity semantics:** guest requests carry `request.user.guest =
 *   true` so handlers can distinguish without inspecting id strings.
 */
@Injectable()
export class CustomerContextGuard implements CanActivate {
  constructor(
    private readonly tokenService: TokenService,
    private readonly prisma: PrismaService,
    private readonly guestSessions: GuestSessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { auth?: AuthContext; user?: Record<string, unknown> }>();

    const bearer = this.extractBearer(request);
    if (bearer) {
      return this.establishFromJwt(request, bearer);
    }

    // Cookie-held customer credentials are the browser-session transport.
    // They are only consulted when no bearer header claims the request, and
    // they outrank guest possession tokens because they are the stronger
    // identity. establishFromJwt still rejects non-customer scopes.
    const accessCookie = extractCustomerAccessCookie(request);
    if (accessCookie) {
      return this.establishFromJwt(request, accessCookie);
    }

    const sessionToken = this.extractSessionToken(request);
    if (sessionToken) {
      return this.establishFromGuestSession(request, sessionToken);
    }

    throw new UnauthorizedException('Authentication or cart session required');
  }

  private async establishFromJwt(
    request: Request & { auth?: AuthContext; user?: Record<string, unknown> },
    token: string,
  ): Promise<boolean> {
    let payload;
    try {
      payload = await this.tokenService.validateAccessToken(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired authentication token');
    }

    if (payload.scope !== 'customer') {
      throw new ForbiddenException('Customer scope required');
    }

    this.establish(
      request,
      {
        identityId: payload.identityId,
        accountId: payload.accountId,
        scope: 'customer',
        tenantId: payload.tenantId,
      },
      false,
    );
    return true;
  }

  private async establishFromGuestSession(
    request: Request & { auth?: AuthContext; user?: Record<string, unknown> },
    token: string,
  ): Promise<boolean> {
    const customerId = await this.guestSessions.resolveSession(token);
    if (!customerId) {
      throw new UnauthorizedException('Invalid or expired cart session');
    }

    this.establish(
      request,
      {
        identityId: customerId,
        accountId: customerId,
        scope: 'customer',
      },
      true,
    );
    return true;
  }

  private establish(
    request: Request & { auth?: AuthContext; user?: Record<string, unknown> },
    authContext: AuthContext,
    guest: boolean,
  ): void {
    request.auth = authContext;
    request.user = {
      sub: authContext.accountId,
      identityId: authContext.identityId,
      accountId: authContext.accountId,
      scopes: [authContext.scope],
      tenantId: authContext.tenantId,
      guest,
    };
    this.prisma.setAuthContext(authContext);
  }

  private extractBearer(request: Request): string | null {
    const header = request.headers.authorization;
    return header?.startsWith('Bearer ') ? header.substring(7) : null;
  }

  private extractSessionToken(request: Request): string | null {
    const header = request.headers['x-cart-session'];
    if (typeof header === 'string' && header.length > 0) return header;
    if (Array.isArray(header)) return header[0] ?? null;
    return null;
  }
}
