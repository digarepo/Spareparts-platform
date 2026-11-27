import { createHash } from 'node:crypto';

export type RedisFeatureArea = 'idempotency' | 'ratelimit' | 'lock' | 'reservation' | 'cache';
export type RedisKeyScope = 'tenant' | 'platform';

export interface RedisKeyInput {
  feature: RedisFeatureArea;
  scope: RedisKeyScope;
  parts: readonly string[];
  tenantId?: string;
  environment?: string;
}

const SAFE_SEGMENT = /^[A-Za-z0-9_.-]{1,128}$/;

/** Returns the environment segment used to prevent cross-environment key collisions. */
export function redisEnvironment(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.REDIS_ENVIRONMENT ?? env.NODE_ENV ?? 'development';
  return keySegment(raw.toLowerCase(), 'environment');
}

/**
 * Builds a bounded, environment-aware Redis key.
 *
 * Tenant-scoped keys must carry a tenant identifier. Platform keys are reserved
 * for platform-owned coordination such as provider-event serialization and must
 * not be used for tenant readable/cacheable state.
 */
export function buildRedisKey(input: RedisKeyInput): string {
  if (!input.parts.length) throw new Error('Redis key parts are required');
  if (input.scope === 'tenant' && !input.tenantId) {
    throw new Error('tenantId is required for tenant-scoped Redis keys');
  }
  if (input.scope === 'platform' && input.tenantId) {
    throw new Error('tenantId is not allowed on platform-scoped Redis keys');
  }

  const environment = input.environment
    ? keySegment(input.environment, 'environment')
    : redisEnvironment();
  const scope =
    input.scope === 'tenant' ? `tenant:${keySegment(input.tenantId!, 'tenantId')}` : 'platform';
  const parts = input.parts.map((part, index) => keySegment(part, `part[${index}]`));
  return ['spareparts', environment, input.feature, scope, ...parts].join(':');
}

/** Builds the canonical tenant-scoped checkout idempotency key. */
export function checkoutIdempotencyKey(input: {
  tenantId: string;
  customerId: string;
  clientKey: string;
  cartId: string;
  environment?: string;
}): string {
  return buildRedisKey({
    feature: 'idempotency',
    scope: 'tenant',
    tenantId: input.tenantId,
    environment: input.environment,
    parts: ['order_create', input.customerId, input.clientKey, input.cartId],
  });
}

/** Builds the platform-owned provider-event serialization lock key. */
export function providerEventLockKey(input: {
  provider: string;
  providerEventId: string;
  environment?: string;
}): string {
  return buildRedisKey({
    feature: 'lock',
    scope: 'platform',
    environment: input.environment,
    parts: ['payment-webhook', input.provider, input.providerEventId],
  });
}

/** Builds a rate-limit key. Tenant identity is included only when the actor is tenant-scoped. */
export function rateLimitKey(input: {
  routeClass: string;
  actorScope: string;
  actorIdentifier: string;
  tenantId?: string;
  environment?: string;
}): string {
  return buildRedisKey({
    feature: 'ratelimit',
    scope: input.tenantId ? 'tenant' : 'platform',
    tenantId: input.tenantId,
    environment: input.environment,
    parts: [input.routeClass, input.actorScope, input.actorIdentifier],
  });
}

/** Builds a payment webhook idempotency key. */
export function paymentWebhookIdempotencyKey(input: {
  provider: string;
  providerEventId: string;
  environment?: string;
}): string {
  return buildRedisKey({
    feature: 'idempotency',
    scope: 'platform',
    environment: input.environment,
    parts: ['payment-webhook', input.provider, input.providerEventId],
  });
}

/** Builds a tenant-scoped ephemeral reservation key. */
export function reservationKey(input: {
  tenantId: string;
  resourceType: string;
  resourceId: string;
  environment?: string;
}): string {
  return buildRedisKey({
    feature: 'reservation',
    scope: 'tenant',
    tenantId: input.tenantId,
    environment: input.environment,
    parts: [input.resourceType, input.resourceId],
  });
}

/** Builds a tenant-scoped derived-cache key. */
export function tenantCacheKey(input: {
  tenantId: string;
  cacheName: string;
  subjectId: string;
  environment?: string;
}): string {
  return buildRedisKey({
    feature: 'cache',
    scope: 'tenant',
    tenantId: input.tenantId,
    environment: input.environment,
    parts: [input.cacheName, input.subjectId],
  });
}

/**
 * Encodes one key segment without exposing unbounded or delimiter-bearing input.
 * Safe operational identifiers remain readable; client-supplied or otherwise
 * unsafe input is represented by a bounded SHA-256 digest.
 */
function keySegment(value: string, name: string): string {
  if (!value) throw new Error(`Redis key ${name} must not be empty`);
  if (SAFE_SEGMENT.test(value)) return value;
  return `h_${createHash('sha256').update(value).digest('hex').slice(0, 32)}`;
}
