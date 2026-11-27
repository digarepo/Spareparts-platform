import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { RateLimitService } from '../../redis/rate-limit.service';
import { rateLimitKey } from '../../redis/redis-keys';
import { classifyApiSurface, rateLimitPolicyForSurface } from './api-surface';

/**
 * Applies bounded, fail-closed abuse protection after authentication guards
 * have had an opportunity to establish verified actor context.
 */
@Injectable()
export class RateLimitInterceptor implements NestInterceptor {
  constructor(private readonly rateLimit: RateLimitService) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { auth?: AuthContext }>();
    const response = http.getResponse<Response>();
    const surface = classifyApiSurface(request.path, request.method);
    if (surface === 'health') return next.handle();

    const auth = request.auth;
    const actorScope = auth?.scope ?? 'anonymous';
    const tenantId = auth?.scope === 'tenant' ? auth.tenantId : undefined;
    const actorIdentifier = auth?.accountId ?? `ip:${request.ip ?? 'unknown'}`;
    const policy = rateLimitPolicyForSurface(surface);
    const key = rateLimitKey({
      routeClass: surface,
      actorScope,
      actorIdentifier: actorFingerprint(actorIdentifier),
      tenantId,
    });

    let decision;
    try {
      decision = await this.rateLimit.consume(key, policy);
    } catch {
      throw new ServiceUnavailableException('Rate-limiting dependency unavailable');
    }

    response.setHeader('x-ratelimit-limit', String(policy.limit));
    response.setHeader('x-ratelimit-remaining', String(decision.remaining));
    response.setHeader('x-ratelimit-reset', String(decision.resetAtUnixSeconds));

    if (!decision.allowed) {
      response.setHeader('retry-after', String(decision.retryAfterSeconds));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Rate limit exceeded',
          retryAfterSeconds: decision.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return next.handle();
  }
}

function actorFingerprint(value: string): string {
  return `actor_${createHash('sha256').update(value).digest('hex').slice(0, 24)}`;
}
