import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';
import { AuthContext, AuthContextManager } from '../../prisma/auth-context.extension';
import type { Actor, RequestContext } from '@spareparts/contracts';
import { assertTenantContextConsistency } from '@spareparts/contracts';
import type { Request } from 'express';

/**
 * Binds verified authentication state to the request pipeline.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** JWT-derived `request.auth` (set by `AuthGuard`) — never
 *   client-supplied headers.
 * - **Pipeline position:** interceptors run after guards, so `request.auth`
 *   is already populated on guarded routes.
 * - **Duties:**
 *   1. Publishes the `AuthContext` to `AuthContextManager` (ALS) so the
 *      fail-closed Prisma extension and RLS transaction helpers see it.
 *   2. Upgrades `request.context.actor` from `anonymous` to the
 *      authenticated actor, so `CurrentRequest`/`getRequestContext()`
 *      consumers observe the verified identity.
 * - **Invariants:** anonymous requests pass through untouched; a missing
 *   `request.auth` means the route is unguarded or auth failed earlier.
 */
@Injectable()
export class AuthContextInterceptor implements NestInterceptor {
  /**
   * Intercepts request to set auth context.
   *
   * @param context - NestJS execution context
   * @param next - Next handler in the chain
   * @returns Observable with auth context set
   */
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { auth?: AuthContext; context?: RequestContext }>();
    const authContext = request.auth;

    if (!authContext) {
      // Anonymous request — the middleware's anonymous context stands.
      return next.handle();
    }

    this.upgradeRequestActor(request, authContext);

    // Bind the lazy Observable pipeline inside an ALS run scope. enterWith is
    // not sufficient once protective async interceptors (for example Redis
    // rate limiting) participate in the chain: continuations can otherwise be
    // created outside the authentication scope.
    return new Observable((subscriber) => {
      const subscription = AuthContextManager.runWithContext(authContext, () =>
        next.handle().subscribe({
          next: (value) => {
            subscriber.next(value);
          },
          error: (error) => {
            AuthContextManager.clearContext();
            subscriber.error(error);
          },
          complete: () => {
            AuthContextManager.clearContext();
            subscriber.complete();
          },
        }),
      );
      return () => subscription.unsubscribe();
    });
  }

  /**
   * Replaces the anonymous actor on the RequestContext with the verified
   * actor derived from the JWT-authenticated `AuthContext`.
   *
   * @remarks The RequestContext object is the same instance stored in the
   * request-scoped AsyncLocalStorage, so in-place mutation is visible to
   * `getRequestContext()` consumers.
   */
  private upgradeRequestActor(
    request: { auth?: AuthContext; context?: RequestContext },
    authContext: AuthContext,
  ): void {
    const ctx = request.context;
    if (!ctx) return;

    const actor: Actor =
      authContext.scope === 'platform'
        ? { kind: 'platform', scope: 'platform', userId: authContext.accountId }
        : authContext.scope === 'tenant'
          ? {
              kind: 'tenant',
              scope: 'tenant',
              userId: authContext.accountId,
              tenantId: authContext.tenantId ?? '',
            }
          : { kind: 'customer', scope: 'customer' };

    ctx.actor = actor;
    ctx.tenantId = authContext.scope === 'tenant' ? authContext.tenantId : undefined;
    assertTenantContextConsistency(ctx);
  }
}
