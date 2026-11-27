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

  return { ok: issues.length === 0, issues };
}

export function assertRuntimeConfig(env: NodeJS.ProcessEnv = process.env): void {
  const result = validateRuntimeConfig(env);
  if (!result.ok) {
    throw new Error(`Runtime configuration invalid: ${result.issues.join('; ')}`);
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
