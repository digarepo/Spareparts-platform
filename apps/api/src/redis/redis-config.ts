export interface RedisRuntimeOptions {
  host: string;
  port: number;
  password?: string;
  db: number;
  connectTimeout: number;
  commandTimeout: number;
  maxRetriesPerRequest: number;
  lazyConnect: boolean;
}

export function redisOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): RedisRuntimeOptions {
  return {
    host: env.REDIS_HOST || 'localhost',
    port: integerEnv(env.REDIS_PORT, 'REDIS_PORT', 6379, 1, 65535),
    password: env.REDIS_PASSWORD,
    db: integerEnv(env.REDIS_DB, 'REDIS_DB', 0, 0, 15),
    connectTimeout: integerEnv(
      env.REDIS_CONNECT_TIMEOUT_MS,
      'REDIS_CONNECT_TIMEOUT_MS',
      2000,
      100,
      30000,
    ),
    commandTimeout: integerEnv(
      env.REDIS_COMMAND_TIMEOUT_MS,
      'REDIS_COMMAND_TIMEOUT_MS',
      1000,
      100,
      30000,
    ),
    maxRetriesPerRequest: integerEnv(
      env.REDIS_MAX_RETRIES_PER_REQUEST,
      'REDIS_MAX_RETRIES_PER_REQUEST',
      3,
      0,
      10,
    ),
    lazyConnect: true,
  };
}

function integerEnv(
  value: string | undefined,
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (
    !Number.isInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum ||
    String(parsed) !== value
  ) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return parsed;
}
