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
import {
  authAbuseRateLimitPolicyForRoute,
  authAbuseRateLimitRouteForPath,
  classifyApiSurface,
  operationalAbuseRateLimitPolicyForRoute,
  operationalAbuseRateLimitRouteForPath,
  rateLimitPolicyForSurface,
  type AuthAbuseRateLimitRoute,
} from './api-surface';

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
      rejectRateLimited(response, decision.retryAfterSeconds);
    }

    await this.consumeAuthAbuseRateLimits(request, response);
    await this.consumeOperationalAbuseRateLimits(request, response);
    return next.handle();
  }

  /**
   * Applies strict authentication abuse lanes in addition to the broad
   * authentication ceiling. The broad ceiling is intentionally consumed first
   * so these lanes tighten, rather than replace or weaken, the existing
   * protective boundary.
   *
   * @param request - HTTP request with optional verified authentication context.
   * @param response - HTTP response receiving bounded rate-limit metadata.
   */
  private async consumeAuthAbuseRateLimits(
    request: Request & { auth?: AuthContext },
    response: Response,
  ): Promise<void> {
    const route = authAbuseRateLimitRouteForPath(request.path, request.method);
    if (!route) return;

    const policy = authAbuseRateLimitPolicyForRoute(route);
    for (const lane of authAbuseRateLimitLanes(route, request)) {
      let decision;
      try {
        decision = await this.rateLimit.consume(
          rateLimitKey({
            routeClass: lane.routeClass,
            actorScope: lane.actorScope,
            actorIdentifier: actorFingerprint(lane.actorIdentifier),
          }),
          policy,
        );
      } catch {
        throw new ServiceUnavailableException('Rate-limiting dependency unavailable');
      }

      if (!decision.allowed) {
        response.setHeader('x-ratelimit-limit', String(policy.limit));
        response.setHeader('x-ratelimit-remaining', String(decision.remaining));
        response.setHeader('x-ratelimit-reset', String(decision.resetAtUnixSeconds));
        rejectRateLimited(response, decision.retryAfterSeconds);
      }
    }
  }

  /**
   * Applies operational abuse lanes for search scraping, cart hoarding,
   * checkout spam, and payment-attempt spam (SEC13-040/041/042). Each lane
   * is bounded by client IP and, when verified, by account, so rotating
   * addresses cannot amplify attempts against a single identity and a
   * single address cannot hide behind many identities.
   *
   * @param request - HTTP request with optional verified authentication context.
   * @param response - HTTP response receiving bounded rate-limit metadata.
   */
  private async consumeOperationalAbuseRateLimits(
    request: Request & { auth?: AuthContext },
    response: Response,
  ): Promise<void> {
    const route = operationalAbuseRateLimitRouteForPath(request.path, request.method);
    if (!route) return;

    const policy = operationalAbuseRateLimitPolicyForRoute(route);
    const lanes: AuthAbuseRateLimitLane[] = [
      {
        routeClass: `op_${route}_ip`,
        actorScope: 'anonymous',
        actorIdentifier: `ip:${request.ip ?? 'unknown'}`,
      },
    ];
    if (request.auth?.accountId) {
      lanes.push({
        routeClass: `op_${route}_account`,
        actorScope: request.auth.scope,
        actorIdentifier: `account:${request.auth.accountId}`,
      });
    }

    for (const lane of lanes) {
      let decision;
      try {
        decision = await this.rateLimit.consume(
          rateLimitKey({
            routeClass: lane.routeClass,
            actorScope: lane.actorScope,
            actorIdentifier: actorFingerprint(lane.actorIdentifier),
          }),
          policy,
        );
      } catch {
        throw new ServiceUnavailableException('Rate-limiting dependency unavailable');
      }

      if (!decision.allowed) {
        response.setHeader('x-ratelimit-limit', String(policy.limit));
        response.setHeader('x-ratelimit-remaining', String(decision.remaining));
        response.setHeader('x-ratelimit-reset', String(decision.resetAtUnixSeconds));
        rejectRateLimited(response, decision.retryAfterSeconds);
      }
    }
  }
}

interface AuthAbuseRateLimitLane {
  routeClass: string;
  actorScope: string;
  actorIdentifier: string;
}

/**
 * Selects bounded actor dimensions for authentication abuse traffic.
 *
 * Login and reset requests are limited by client IP and normalized email so a
 * distributed caller cannot use unrelated addresses to bypass either dimension.
 * The email counter is consumed before account lookup, so it cannot reveal
 * whether the account exists. MFA verification is bounded by client IP and by
 * the challenge ticket digest, so the 6-digit code space cannot be swept from
 * rotating addresses. Token-confirmation lanes are client-IP bounded; bearer
 * tokens themselves are never placed in a coordination key. Authenticated
 * resend is bounded by both verified account and client IP.
 *
 * @param route - Abuse lane route selected at the API boundary.
 * @param request - HTTP request with optional verified authentication context.
 * @returns Bounded lane identities without raw actor or bearer-token material.
 */
function authAbuseRateLimitLanes(
  route: AuthAbuseRateLimitRoute,
  request: Request & { auth?: AuthContext },
): AuthAbuseRateLimitLane[] {
  const ipLane: AuthAbuseRateLimitLane = {
    routeClass: `auth_${route}_ip`,
    actorScope: 'anonymous',
    actorIdentifier: `ip:${request.ip ?? 'unknown'}`,
  };

  if (route === 'login' || route === 'password_reset_request') {
    const lanes = [ipLane];
    const email = normalizedEmail(request.body);
    if (email) {
      lanes.push({
        routeClass: `auth_${route}_email`,
        actorScope: 'anonymous',
        actorIdentifier: `email:${email}`,
      });
    }
    return lanes;
  }

  if (route === 'mfa_verify') {
    const lanes = [ipLane];
    const ticket = normalizedMfaTicket(request.body);
    if (ticket) {
      lanes.push({
        routeClass: `auth_${route}_ticket`,
        actorScope: 'anonymous',
        actorIdentifier: `mfa_ticket:${ticket}`,
      });
    }
    return lanes;
  }

  if (route === 'email_verification_resend' && request.auth?.accountId) {
    return [
      ipLane,
      {
        routeClass: `auth_${route}_account`,
        actorScope: request.auth.scope,
        actorIdentifier: `account:${request.auth.accountId}`,
      },
    ];
  }

  return [ipLane];
}

function normalizedMfaTicket(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const ticket = (body as { mfaTicket?: unknown }).mfaTicket;
  if (typeof ticket !== 'string') return undefined;
  const normalized = ticket.trim();
  return normalized.length > 0 && normalized.length <= 1024 ? normalized : undefined;
}

function normalizedEmail(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const email = (body as { email?: unknown }).email;
  if (typeof email !== 'string') return undefined;
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 && normalized.length <= 255 ? normalized : undefined;
}

function rejectRateLimited(response: Response, retryAfterSeconds: number): never {
  response.setHeader('retry-after', String(retryAfterSeconds));
  throw new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      message: 'Rate limit exceeded',
      retryAfterSeconds,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

function actorFingerprint(value: string): string {
  return `actor_${createHash('sha256').update(value).digest('hex').slice(0, 24)}`;
}
