import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

import { CorrelationIdSchema, type RequestContext } from '@spareparts/contracts';

import { runWithRequestContext } from '../infrastructure/request-context';

/**
 * Builds a canonical `RequestContext` at the HTTP trust boundary.
 *
 * @remarks
 * Every request begins as `anonymous`. Security identity is NEVER derived
 * from client-supplied headers — `x-actor-kind`, `x-scope`, `x-tenant-id`
 * and `x-user-id` are ignored by design. Authenticated requests have their
 * actor upgraded by `AuthContextInterceptor` from the JWT-derived
 * `request.auth` set by `AuthGuard`.
 */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  /**
   * Establishes request context and propagates it via AsyncLocalStorage.
   *
   * @param req - Express request.
   * @param res - Express response.
   * @param next - Next middleware.
   */
  use(req: Request, res: Response, next: NextFunction): void {
    const suppliedCorrelationId = req.header('x-correlation-id');
    const correlationId =
      suppliedCorrelationId && CorrelationIdSchema.safeParse(suppliedCorrelationId).success
        ? suppliedCorrelationId
        : randomUUID();
    const ctx: RequestContext = {
      correlationId,
      actor: { kind: 'anonymous', scope: 'customer' },
      tenantId: undefined,
    };

    res.setHeader('x-correlation-id', ctx.correlationId);

    // Attach context to request for decorator access
    (req as Request & { context: RequestContext }).context = ctx;

    runWithRequestContext(ctx, () => {
      next();
    });
  }
}
