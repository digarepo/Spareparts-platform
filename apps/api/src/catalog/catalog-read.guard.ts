import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { REQUIRES_PERMISSION_KEY } from '../auth/decorators/requires-permission.decorator';
import { AuthContextManager, type AuthContext } from '../prisma/auth-context.extension';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Enforces tenant catalog-read grants on dual-mode public/tenant reads.
 *
 * @remarks
 * The catalog GET endpoints are intentionally public for anonymous storefront
 * traffic. Anonymous and non-tenant callers are therefore allowed through and
 * the service/repository layers reduce them to the published public-read
 * boundary. When the verified caller is a tenant staff account, however, the
 * same endpoint can expose tenant-private drafts and inactive products, so the
 * declared `view:catalog` grant is mandatory. The grant is evaluated against
 * live role assignments inside the caller's own tenant scope, matching
 * PermissionsGuard's deny-by-default posture.
 */
@Injectable()
export class CatalogReadGuard implements CanActivate {
  private readonly logger = new Logger(CatalogReadGuard.name);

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

    if (!auth || auth.scope !== 'tenant') {
      return true;
    }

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
        `Catalog read permission denied: account=${auth.accountId} scope=${auth.scope} required=${required}`,
      );
      throw new ForbiddenException(`The ${required} permission is required`);
    }

    return true;
  }
}
