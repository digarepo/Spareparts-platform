import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import type { Request } from 'express';

/**
 * Locks non-active tenants out of selling operations.
 *
 * @remarks
 * - **Pipeline position:** must run after `AuthGuard`, which establishes
 *   `request.auth`. Apply only to tenant selling-operation controllers
 *   (catalog, inventory, orders, fulfillment). Onboarding surfaces such as
 *   settings, compliance documents, and profile intentionally do not use
 *   this guard so a pending owner can complete the evidence reviewers need.
 * - **Enforcement:** tenant-scope callers are allowed only while their
 *   tenant lifecycle status is `active`. Pending tenants keep sign-in and
 *   onboarding access but cannot operate the store; suspended and rejected
 *   tenants are locked out by the same check. Non-tenant scopes pass
 *   through unaffected.
 * - **Failure mode:** deny-by-default. An unresolvable tenant row fails
 *   closed.
 */
@Injectable()
export class ActiveTenantGuard implements CanActivate {
  private readonly logger = new Logger(ActiveTenantGuard.name);

  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    const auth = request.auth;

    if (!auth || auth.scope !== 'tenant' || !auth.tenantId) {
      return true;
    }

    // Guards run before interceptors, so the query must be awaited inside an
    // explicit context scope like the permissions grant check.
    const tenant = await AuthContextManager.withContext(auth, () =>
      this.prisma.db.tenant.findUnique({
        where: { id: auth.tenantId },
        select: { status: true },
      }),
    );

    if (!tenant || tenant.status !== 'active') {
      this.logger.warn(
        `Selling operation denied: account=${auth.accountId} tenant=${auth.tenantId} status=${tenant?.status ?? 'missing'}`,
      );
      throw new ForbiddenException(
        'This store is not active. Selling operations are available after the platform approves onboarding or reinstates the tenant.',
      );
    }

    return true;
  }
}
