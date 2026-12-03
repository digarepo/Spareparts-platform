import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import { REQUIRES_PERMISSION_KEY } from '../decorators/requires-permission.decorator';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import type { Request } from 'express';

/**
 * Enforces durable permission grants declared with `@RequiresPermission`.
 *
 * @remarks
 * - **Pipeline position:** must run after `AuthGuard`, which establishes
 *   `request.auth` and the AsyncLocalStorage-bound RLS context.
 * - **Evaluation:** the grant is checked against live role assignments on
 *   every request. Revocation takes effect immediately; there is no
 *   permission caching.
 * - **Scope resolution:** the permission is evaluated in the caller's own
 *   scope. Tenant commerce endpoints therefore cannot be satisfied by
 *   platform-scoped grants and vice versa, even when the code string is
 *   identical across scopes.
 * - **Failure mode:** deny-by-default. Missing auth context, missing grant,
 *   or an unresolvable scope all fail closed.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  private readonly logger = new Logger(PermissionsGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<string>(REQUIRES_PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!required) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    const auth = request.auth;

    if (!auth) {
      throw new UnauthorizedException('Authentication token required');
    }

    // Guards run before interceptors, so the interceptor's ALS binding does
    // not exist yet. PrismaPromises are lazy and execute where awaited, so
    // the grant check must be awaited inside an explicit context scope —
    // ambient enterWith state cannot be relied upon here.
    const grant = await AuthContextManager.withContext(auth, () =>
      this.prisma.db.accountRole.findFirst({
        where: {
          accountId: auth.accountId,
          role: {
            scopeCode: auth.scope,
            rolePermissions: {
              some: {
                permission: { code: required, scopeCode: auth.scope },
              },
            },
          },
        },
        select: { id: true },
      }),
    );

    if (!grant) {
      this.logger.warn(
        `Permission denied: account=${auth.accountId} scope=${auth.scope} required=${required}`,
      );
      throw new ForbiddenException(`The ${required} permission is required`);
    }

    return true;
  }
}
