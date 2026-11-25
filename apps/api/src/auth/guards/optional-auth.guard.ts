import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { TokenService } from '../../infrastructure/token.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContext } from '../../prisma/auth-context.extension';
import type { Request } from 'express';

/**
 * Optional authentication guard for dual-mode endpoints.
 *
 * @remarks
 * - **Scope:** endpoints that serve both anonymous/public reads and
 *   authenticated operations (e.g. the catalog controller).
 * - **Authority:** JWT validation and identity establishment.
 * - **Invariants:**
 *      - No Bearer token → request proceeds as anonymous; the
 *        `AuthContextInterceptor` leaves the middleware's anonymous
 *        `RequestContext` in place and downstream service/RLS checks
 *        fail closed for tenant/platform operations.
 *      - A Bearer token that fails validation → 401. A forged or expired
 *        credential must never silently downgrade to anonymous.
 *      - `request.auth` is populated only from verified token claims,
 *        mirroring `AuthGuard` exactly.
 */
@Injectable()
export class OptionalAuthGuard implements CanActivate {
    constructor(
        private readonly tokenService: TokenService,
        private readonly prisma: PrismaService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
        const token = this.extractTokenFromRequest(request);

        if (!token) {
            return true;
        }

        try {
            const payload = await this.tokenService.validateAccessToken(token);

            const authContext: AuthContext = {
                identityId: payload.identityId,
                accountId: payload.accountId,
                scope: payload.scope,
                tenantId: payload.tenantId,
            };

            request.auth = authContext;
            request.user = {
                sub: authContext.accountId,
                identityId: authContext.identityId,
                accountId: authContext.accountId,
                scopes: [authContext.scope],
                tenantId: authContext.tenantId,
            };

            this.prisma.setAuthContext(authContext);
            return true;
        } catch (error) {
            throw new UnauthorizedException('Invalid or expired authentication token');
        }
    }

    private extractTokenFromRequest(request: Request): string | null {
        const authHeader = request.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            return authHeader.substring(7);
        }
        return null;
    }
}
