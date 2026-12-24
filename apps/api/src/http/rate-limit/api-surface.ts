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
  const normalized = (path.split('?')[0] ?? path).toLowerCase();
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
  const name = `RATE_LIMIT_${surface.toUpperCase()}_PER_MINUTE`;
  return perMinutePolicy(name, DEFAULT_POLICIES[surface], env);
}

export type AuthAbuseRateLimitRoute =
  | 'login'
  | 'mfa_verify'
  | 'password_reset_request'
  | 'password_reset_confirm'
  | 'email_verification_resend'
  | 'email_verification_confirm';

/**
 * Stricter authentication abuse lanes layered beneath the broad
 * authentication ceiling. These bounds constrain frequency only; account and
 * token truth remain exclusively with the authentication authority.
 */
const DEFAULT_AUTH_RECOVERY_POLICIES: Record<AuthAbuseRateLimitRoute, RateLimitPolicyConfig> = {
  login: { limit: 10, windowSeconds: 60 },
  mfa_verify: { limit: 10, windowSeconds: 60 },
  password_reset_request: { limit: 3, windowSeconds: 60 },
  password_reset_confirm: { limit: 5, windowSeconds: 60 },
  email_verification_resend: { limit: 2, windowSeconds: 60 },
  email_verification_confirm: { limit: 5, windowSeconds: 60 },
};

const AUTH_RECOVERY_RATE_LIMIT_ENV: Record<AuthAbuseRateLimitRoute, string> = {
  login: 'RATE_LIMIT_AUTH_LOGIN_PER_MINUTE',
  mfa_verify: 'RATE_LIMIT_AUTH_MFA_VERIFY_PER_MINUTE',
  password_reset_request: 'RATE_LIMIT_AUTH_PASSWORD_RESET_REQUEST_PER_MINUTE',
  password_reset_confirm: 'RATE_LIMIT_AUTH_PASSWORD_RESET_CONFIRM_PER_MINUTE',
  email_verification_resend: 'RATE_LIMIT_AUTH_EMAIL_VERIFICATION_RESEND_PER_MINUTE',
  email_verification_confirm: 'RATE_LIMIT_AUTH_EMAIL_VERIFICATION_CONFIRM_PER_MINUTE',
};

/**
 * Classifies the small set of authentication abuse routes requiring strict bounded lanes.
 *
 * @param path - Request path, with or without query string.
 * @param method - HTTP method for the request.
 * @returns The abuse lane route, or undefined when no strict lane applies.
 */
export function authAbuseRateLimitRouteForPath(
  path: string,
  method: string,
): AuthAbuseRateLimitRoute | undefined {
  if (method.toUpperCase() !== 'POST') return undefined;
  const normalized = ((path.split('?')[0] ?? '').replace(/\/+$/, '') || '/').toLowerCase();
  switch (normalized) {
    case '/auth/login':
      return 'login';
    case '/auth/mfa/verify':
      return 'mfa_verify';
    case '/auth/password/reset':
      return 'password_reset_request';
    case '/auth/password/reset/confirm':
      return 'password_reset_confirm';
    case '/auth/email/verification/resend':
      return 'email_verification_resend';
    case '/auth/email/verification/confirm':
      return 'email_verification_confirm';
    default:
      return undefined;
  }
}

/**
 * Returns the configurable fixed-window policy for one authentication abuse lane.
 *
 * @param route - Abuse lane route to configure.
 * @param env - Environment map used as the operational configuration source.
 * @returns The lane request limit and fixed window in seconds.
 */
export function authAbuseRateLimitPolicyForRoute(
  route: AuthAbuseRateLimitRoute,
  env: NodeJS.ProcessEnv = process.env,
): RateLimitPolicyConfig {
  return perMinutePolicy(
    AUTH_RECOVERY_RATE_LIMIT_ENV[route],
    DEFAULT_AUTH_RECOVERY_POLICIES[route],
    env,
  );
}

function perMinutePolicy(
  name: string,
  fallback: RateLimitPolicyConfig,
  env: NodeJS.ProcessEnv,
): RateLimitPolicyConfig {
  const override = env[name];
  if (!override) return fallback;
  const parsed = Number.parseInt(override, 10);
  if (
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > 1_000_000 ||
    String(parsed) !== override
  ) {
    throw new Error(`${name} must be an integer rate`);
  }
  return { limit: parsed, windowSeconds: 60 };
}

/**
 * Operational abuse lanes for high-value public and customer endpoints
 * (SEC13-040/041/042). These bound attempt frequency only; domain truth
 * remains with the services behind the routes.
 */
export type OperationalAbuseRoute =
  | 'search_read'
  | 'cart_mutation'
  | 'checkout_attempt'
  | 'payment_attempt'
  | 'staff_password_reset'
  | 'staff_mfa_reset'
  | 'staff_session_revoke'
  | 'order_event_replay';

const DEFAULT_OPERATIONAL_ABUSE_POLICIES: Record<OperationalAbuseRoute, RateLimitPolicyConfig> = {
  search_read: { limit: 60, windowSeconds: 60 },
  cart_mutation: { limit: 60, windowSeconds: 60 },
  checkout_attempt: { limit: 10, windowSeconds: 60 },
  payment_attempt: { limit: 10, windowSeconds: 60 },
  // Administrative credential recovery verifies the actor's own password or
  // MFA code on every call. Argon2 cost alone is not a bound: strict lanes
  // per actor and per client address cap verification attempts outright.
  staff_password_reset: { limit: 5, windowSeconds: 60 },
  staff_mfa_reset: { limit: 5, windowSeconds: 60 },
  staff_session_revoke: { limit: 10, windowSeconds: 60 },
  order_event_replay: { limit: 10, windowSeconds: 60 },
};

const OPERATIONAL_ABUSE_RATE_LIMIT_ENV: Record<OperationalAbuseRoute, string> = {
  search_read: 'RATE_LIMIT_SEARCH_READ_PER_MINUTE',
  cart_mutation: 'RATE_LIMIT_CART_MUTATION_PER_MINUTE',
  checkout_attempt: 'RATE_LIMIT_CHECKOUT_ATTEMPT_PER_MINUTE',
  payment_attempt: 'RATE_LIMIT_PAYMENT_ATTEMPT_PER_MINUTE',
  staff_password_reset: 'RATE_LIMIT_STAFF_PASSWORD_RESET_PER_MINUTE',
  staff_mfa_reset: 'RATE_LIMIT_STAFF_MFA_RESET_PER_MINUTE',
  staff_session_revoke: 'RATE_LIMIT_STAFF_SESSION_REVOKE_PER_MINUTE',
  order_event_replay: 'RATE_LIMIT_ORDER_EVENT_REPLAY_PER_MINUTE',
};

/**
 * Classifies routes carrying operational abuse lanes (scraping, hoarding,
 * attempt spam). Read-heavy search gets a generous bound; attempt surfaces
 * get tight bounds because each call is a real commitment or provider call.
 *
 * @param path - Request path, with or without query string.
 * @param method - HTTP method for the request.
 * @returns The operational abuse lane route, or undefined.
 */
export function operationalAbuseRateLimitRouteForPath(
  path: string,
  method: string,
): OperationalAbuseRoute | undefined {
  const normalized = ((path.split('?')[0] ?? '').replace(/\/+$/, '') || '/').toLowerCase();
  const upper = method.toUpperCase();

  if (upper === 'GET' && (normalized === '/search' || normalized === '/search/products')) {
    return 'search_read';
  }
  if (
    (upper === 'POST' && normalized === '/carts/session') ||
    (upper === 'PUT' && normalized === '/carts/lines')
  ) {
    return 'cart_mutation';
  }
  if (upper === 'POST' && (normalized === '/checkout' || normalized.startsWith('/checkout/'))) {
    return 'checkout_attempt';
  }
  if (
    upper === 'POST' &&
    (normalized === '/payments/intents' || normalized === '/payments/sessions')
  ) {
    return 'payment_attempt';
  }
  if (upper === 'POST' && /^\/admin\/staff\/[^/]+\/password\/reset$/.test(normalized)) {
    return 'staff_password_reset';
  }
  if (upper === 'POST' && /^\/admin\/staff\/[^/]+\/mfa\/reset$/.test(normalized)) {
    return 'staff_mfa_reset';
  }
  if (upper === 'POST' && /^\/admin\/staff\/[^/]+\/sessions\/revoke$/.test(normalized)) {
    return 'staff_session_revoke';
  }
  if (upper === 'POST' && /^\/admin\/order-event-deliveries\/[^/]+\/replay$/.test(normalized)) {
    return 'order_event_replay';
  }
  return undefined;
}

/**
 * Returns the configurable fixed-window policy for one operational abuse lane.
 *
 * @param route - Abuse lane route to configure.
 * @param env - Environment source for operational overrides.
 * @returns The lane request limit and fixed window in seconds.
 */
export function operationalAbuseRateLimitPolicyForRoute(
  route: OperationalAbuseRoute,
  env: NodeJS.ProcessEnv = process.env,
): RateLimitPolicyConfig {
  return perMinutePolicy(
    OPERATIONAL_ABUSE_RATE_LIMIT_ENV[route],
    DEFAULT_OPERATIONAL_ABUSE_POLICIES[route],
    env,
  );
}
