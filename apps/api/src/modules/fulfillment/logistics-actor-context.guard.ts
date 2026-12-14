import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { TokenService } from '../../infrastructure/token.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { extractCustomerAccessCookie } from '../../auth/customer-session-cookies';
import { GuestSessionService } from '../carts/guest-session.service';

/**
 * Establishes tenant, platform, or customer context for logistics tracking reads.
 *
 * @remarks This guard exists because shipment tracking is one shared resource
 * boundary with actor-specific database visibility: tenants and platform actors
 * use bearer JWTs, while customers may use either a customer JWT or a guest
 * cart-session possession token. Write endpoints continue to use tenant-only
 * authentication guards.
 */
@Injectable()
export class LogisticsActorContextGuard implements CanActivate {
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
      let payload;
      try {
        payload = await this.tokenService.validateAccessToken(bearer);
      } catch {
        throw new UnauthorizedException('Invalid or expired authentication token');
      }
      if (!['customer', 'tenant', 'platform'].includes(payload.scope)) {
        throw new ForbiddenException('Customer, tenant, or platform scope required');
      }
      this.establish(request, {
        identityId: payload.identityId,
        accountId: payload.accountId,
        scope: payload.scope,
        tenantId: payload.tenantId,
      });
      return true;
    }

    // Cookie-held customer credentials outrank guest possession tokens for
    // the same reason as in CustomerContextGuard: they are the stronger
    // identity. Bearer clients are unaffected because a bearer header always
    // claims the request first.
    const accessCookie = extractCustomerAccessCookie(request);
    if (accessCookie) {
      let payload;
      try {
        payload = await this.tokenService.validateAccessToken(accessCookie);
      } catch {
        throw new UnauthorizedException('Invalid or expired authentication token');
      }
      if (payload.scope !== 'customer') {
        throw new ForbiddenException('Customer, tenant, or platform scope required');
      }
      this.establish(request, {
        identityId: payload.identityId,
        accountId: payload.accountId,
        scope: payload.scope,
        tenantId: payload.tenantId,
      });
      return true;
    }

    const sessionToken = this.extractSessionToken(request);
    if (!sessionToken) throw new UnauthorizedException('Authentication or cart session required');
    const customerId = await this.guestSessions.resolveSession(sessionToken);
    if (!customerId) throw new UnauthorizedException('Invalid or expired cart session');
    this.establish(request, {
      identityId: customerId,
      accountId: customerId,
      scope: 'customer',
    });
    return true;
  }

  private establish(
    request: Request & { auth?: AuthContext; user?: Record<string, unknown> },
    authContext: AuthContext,
  ): void {
    request.auth = authContext;
    request.user = {
      sub: authContext.accountId,
      identityId: authContext.identityId,
      accountId: authContext.accountId,
      scopes: [authContext.scope],
      tenantId: authContext.tenantId,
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
