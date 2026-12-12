import { validateSearchInfrastructureConfig } from '@spareparts/search-infrastructure';
import { assertValidFeatureGateValues } from './feature-gates';

export interface RuntimeConfigValidationResult {
  ok: boolean;
  issues: string[];
}

export function validateRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeConfigValidationResult {
  const issues: string[] = [];

  if (!env.DATABASE_URL) {
    issues.push('DATABASE_URL is required');
  } else {
    try {
      const databaseUrl = new URL(env.DATABASE_URL);
      if (!['postgresql:', 'postgres:'].includes(databaseUrl.protocol)) {
        issues.push('DATABASE_URL must use the postgresql scheme');
      }
    } catch {
      issues.push('DATABASE_URL must be a valid URL');
    }
  }

  validatePort(env.PORT, 'PORT', issues, false);
  validatePort(env.REDIS_PORT, 'REDIS_PORT', issues, false);

  if (env.NODE_ENV === 'production') {
    for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
      if (!env[name] || env[name]!.length < 32) {
        issues.push(`${name} must be configured with at least 32 characters in production`);
      }
    }
    if (!env.REDIS_HOST && !env.REDIS_URL) {
      issues.push('REDIS_HOST or REDIS_URL is required in production');
    }
  }

  validateDeployedRuntimeConfig(env, issues);
  validateRateLimitOverrides(env, issues);
  validateCustomerCookieConfig(env, issues);
  try {
    validateSearchInfrastructureConfig(env);
  } catch (error) {
    issues.push(error instanceof Error ? error.message : String(error));
  }

  return { ok: issues.length === 0, issues };
}

export function assertRuntimeConfig(env: NodeJS.ProcessEnv = process.env): void {
  assertValidFeatureGateValues(env);
  const result = validateRuntimeConfig(env);
  if (!result.ok) {
    throw new Error(`Runtime configuration invalid: ${result.issues.join('; ')}`);
  }
}

/**
 * Validates deployment-only integrations whose localhost or development
 * fallbacks must never silently activate outside local development.
 *
 * @remarks Unset `NODE_ENV`, `development`, and `test` preserve the zero-config
 * local workflow. Any other deployment-shaped environment must provide the
 * public application URLs and real object-storage adapter explicitly.
 */
function validateDeployedRuntimeConfig(env: NodeJS.ProcessEnv, issues: string[]): void {
  for (const name of ['MERCHANT_DASHBOARD_URL', 'PLATFORM_ADMIN_URL', 'STOREFRONT_URL'] as const) {
    validateHttpUrl(env, name, issues);
  }
  validateHttpUrl(env, 'MEDIA_PUBLIC_BASE_URL', issues);

  const localDevelopment =
    !env.NODE_ENV || env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  if (localDevelopment) return;

  if (env.MAIL_PROVIDER === 'resend') {
    if (!env.RESEND_API_KEY?.trim()) {
      issues.push('RESEND_API_KEY is required when MAIL_PROVIDER=resend outside development');
    }
    if (!env.MAIL_FROM?.trim()) {
      issues.push('MAIL_FROM is required when MAIL_PROVIDER=resend outside development');
    }
  }

  // Media storage is provider-aware (DEP151): the approved lean deployment
  // profile uses the filesystem adapter on a persistent volume, so S3 is not
  // universally mandatory. What remains mandatory is an EXPLICIT choice:
  // production never silently falls back to provider-default behavior.
  const mediaProvider = (env.MEDIA_STORAGE_PROVIDER ?? '').trim().toLowerCase();
  if (mediaProvider === 'filesystem') {
    if (!env.MEDIA_UPLOAD_SECRET?.trim() || env.MEDIA_UPLOAD_SECRET.length < 32) {
      issues.push(
        'MEDIA_UPLOAD_SECRET of at least 32 characters is required when MEDIA_STORAGE_PROVIDER=filesystem outside development',
      );
    }
    if (!env.API_PUBLIC_URL?.trim()) {
      issues.push(
        'API_PUBLIC_URL is required when MEDIA_STORAGE_PROVIDER=filesystem outside development',
      );
    }
    if (!env.MEDIA_STORAGE_ROOT?.trim()) {
      issues.push(
        'MEDIA_STORAGE_ROOT is required when MEDIA_STORAGE_PROVIDER=filesystem outside development (must map to a persistent volume)',
      );
    }
  } else {
    if (!env.MEDIA_S3_BUCKET?.trim()) {
      issues.push(
        'MEDIA_S3_BUCKET is required outside development unless MEDIA_STORAGE_PROVIDER=filesystem is explicitly configured',
      );
    }
    if (!env.MEDIA_PUBLIC_BASE_URL?.trim()) {
      issues.push('MEDIA_PUBLIC_BASE_URL is required outside development for S3 media storage');
    }
  }
  for (const name of ['MERCHANT_DASHBOARD_URL', 'PLATFORM_ADMIN_URL', 'STOREFRONT_URL'] as const) {
    if (!env[name]?.trim()) issues.push(`${name} is required outside development`);
  }
}

function validateHttpUrl(env: NodeJS.ProcessEnv, name: string, issues: string[]): void {
  const value = env[name]?.trim();
  if (!value) return;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) {
      issues.push(`${name} must be an absolute http or https URL`);
    }
  } catch {
    issues.push(`${name} must be an absolute http or https URL`);
  }
}

/**
 * Validates the customer cookie-transport posture.
 *
 * @remarks SameSite=None is only meaningful over Secure cookies, and
 * production must never deploy plaintext session cookies: cross-site
 * network observers would otherwise capture customer credentials even
 * though JavaScript cannot read them.
 */
function validateCustomerCookieConfig(env: NodeJS.ProcessEnv, issues: string[]): void {
  const secure = env.CUSTOMER_AUTH_COOKIE_SECURE?.trim().toLowerCase();
  if (secure !== undefined && secure !== '' && secure !== 'true' && secure !== 'false') {
    issues.push('CUSTOMER_AUTH_COOKIE_SECURE must be true or false when configured');
  }
  const sameSite = env.CUSTOMER_AUTH_COOKIE_SAMESITE?.trim().toLowerCase();
  if (
    sameSite !== undefined &&
    sameSite !== '' &&
    sameSite !== 'lax' &&
    sameSite !== 'strict' &&
    sameSite !== 'none'
  ) {
    issues.push('CUSTOMER_AUTH_COOKIE_SAMESITE must be lax, strict, or none');
  }
  const secureEnabled = secure === 'true' || (secure !== 'false' && env.NODE_ENV === 'production');
  if (sameSite === 'none' && !secureEnabled) {
    issues.push('CUSTOMER_AUTH_COOKIE_SAMESITE=none requires secure customer cookies');
  }
  if (env.NODE_ENV === 'production' && secure === 'false') {
    issues.push('CUSTOMER_AUTH_COOKIE_SECURE must not be false in production');
  }
}

function validateRateLimitOverrides(env: NodeJS.ProcessEnv, issues: string[]): void {
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith('RATE_LIMIT_') || !name.endsWith('_PER_MINUTE') || value === undefined) {
      continue;
    }
    const parsed = Number.parseInt(value, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1_000_000 || String(parsed) !== value) {
      issues.push(`${name} must be an integer between 1 and 1000000`);
    }
  }
}

function validatePort(
  value: string | undefined,
  name: string,
  issues: string[],
  required: boolean,
): void {
  if (!value) {
    if (required) issues.push(`${name} is required`);
    return;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535 || String(parsed) !== value) {
    issues.push(`${name} must be an integer between 1 and 65535`);
  }
}
