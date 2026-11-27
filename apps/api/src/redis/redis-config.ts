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
  const urlConfig = redisUrlConfig(env.REDIS_URL);
  return {
    host: env.REDIS_HOST || urlConfig.host || 'localhost',
    port: integerEnv(env.REDIS_PORT, 'REDIS_PORT', urlConfig.port ?? 6379, 1, 65535),
    password: env.REDIS_PASSWORD ?? urlConfig.password,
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

function redisUrlConfig(value: string | undefined): {
  host?: string;
  port?: number;
  password?: string;
} {
  if (!value) return {};
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('REDIS_URL must be a valid URL');
  }
  if (!['redis:', 'rediss:'].includes(url.protocol)) {
    throw new Error('REDIS_URL must use the redis or rediss scheme');
  }
  return {
    host: url.hostname || undefined,
    port: url.port ? Number.parseInt(url.port, 10) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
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
