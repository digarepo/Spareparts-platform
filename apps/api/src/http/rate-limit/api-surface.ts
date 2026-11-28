export type ApiSurfaceClass =
  | 'health'
  | 'authentication'
  | 'webhook'
  | 'public_read'
  | 'customer'
  | 'tenant'
  | 'platform'
  | 'internal';

/** Classifies API routes for protective controls without changing route semantics. */
export function classifyApiSurface(path: string, method: string): ApiSurfaceClass {
  const normalized = path.split('?')[0] ?? path;
  const upperMethod = method.toUpperCase();

  if (normalized === '/health' || normalized.startsWith('/health/')) return 'health';
  if (normalized.startsWith('/payments/webhook')) return 'webhook';
  if (normalized.startsWith('/auth/')) return 'authentication';
  if (normalized.startsWith('/payments/reconciliation')) return 'platform';
  if (normalized.startsWith('/platform') || normalized.startsWith('/admin')) return 'platform';
  if (normalized.startsWith('/internal')) return 'internal';
  if (
    normalized.startsWith('/fulfillments') ||
    normalized.startsWith('/shipments') ||
    normalized.startsWith('/inventory') ||
    normalized.startsWith('/tenants')
  ) {
    return 'tenant';
  }
  if (
    upperMethod === 'GET' &&
    (normalized.startsWith('/catalog') ||
      normalized.startsWith('/products') ||
      normalized.startsWith('/search'))
  ) {
    return 'public_read';
  }
  return 'customer';
}

export interface RateLimitPolicyConfig {
  limit: number;
  windowSeconds: number;
}

const DEFAULT_POLICIES: Record<Exclude<ApiSurfaceClass, 'health'>, RateLimitPolicyConfig> = {
  authentication: { limit: 30, windowSeconds: 60 },
  webhook: { limit: 600, windowSeconds: 60 },
  public_read: { limit: 300, windowSeconds: 60 },
  customer: { limit: 600, windowSeconds: 60 },
  tenant: { limit: 600, windowSeconds: 60 },
  platform: { limit: 300, windowSeconds: 60 },
  internal: { limit: 1200, windowSeconds: 60 },
};

/** Returns operational rate-limit policy. Limits may be tuned without changing domain semantics. */
export function rateLimitPolicyForSurface(
  surface: Exclude<ApiSurfaceClass, 'health'>,
  env: NodeJS.ProcessEnv = process.env,
): RateLimitPolicyConfig {
  const fallback = DEFAULT_POLICIES[surface];
  const override = env[`RATE_LIMIT_${surface.toUpperCase()}_PER_MINUTE`];
  if (!override) return fallback;
  const parsed = Number.parseInt(override, 10);
  if (
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > 1_000_000 ||
    String(parsed) !== override
  ) {
    throw new Error(`RATE_LIMIT_${surface.toUpperCase()}_PER_MINUTE must be an integer rate`);
  }
  return { limit: parsed, windowSeconds: 60 };
}
