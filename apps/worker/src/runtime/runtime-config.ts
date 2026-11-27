import { validateSearchInfrastructureConfig } from '@spareparts/search-infrastructure';
import { assertValidFeatureGateValues } from './feature-gates';
export interface WorkerRuntimeConfig {
  databaseUrl: string;
  redisHost: string;
  redisPort: number;
  nodeEnv: string;
}

/** Validates worker startup configuration without exposing secret values. */
export function validateWorkerRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): WorkerRuntimeConfig {
  assertValidFeatureGateValues(env);
  const issues: string[] = [];
  if (!env.DATABASE_URL) issues.push('DATABASE_URL is required');
  else {
    try {
      const url = new URL(env.DATABASE_URL);
      if (!['postgresql:', 'postgres:'].includes(url.protocol)) {
        issues.push('DATABASE_URL must use the postgresql scheme');
      }
    } catch {
      issues.push('DATABASE_URL must be a valid URL');
    }
  }
  const redisPort = parsePort(env.REDIS_PORT ?? '6379', 'REDIS_PORT', issues);
  if (!env.REDIS_HOST) issues.push('REDIS_HOST is required');
  if (env.NODE_ENV === 'production') {
    for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
      if (!env[name] || env[name]!.length < 32) {
        issues.push(`${name} must be configured with at least 32 characters in production`);
      }
    }
  }
  try {
    validateSearchInfrastructureConfig(env);
  } catch (error) {
    issues.push(error instanceof Error ? error.message : String(error));
  }
  if (issues.length) throw new Error(`Worker runtime configuration invalid: ${issues.join('; ')}`);
  return Object.freeze({
    databaseUrl: env.DATABASE_URL!,
    redisHost: env.REDIS_HOST!,
    redisPort,
    nodeEnv: env.NODE_ENV ?? 'development',
  });
}

function parsePort(value: string, name: string, issues: string[]): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535 || String(parsed) !== value) {
    issues.push(`${name} must be an integer between 1 and 65535`);
    return 6379;
  }
  return parsed;
}
