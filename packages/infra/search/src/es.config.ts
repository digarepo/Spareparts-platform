export interface SearchInfrastructureConfig {
  node: string;
  requestTimeoutMs: number;
  maxRetries: number;
  productAlias: string;
}

export function validateSearchInfrastructureConfig(
  env: NodeJS.ProcessEnv = process.env,
): SearchInfrastructureConfig {
  const issues: string[] = [];
  const explicitUrl = env.ELASTICSEARCH_URL;
  const host = env.ELASTIC_HOST ?? 'localhost';
  const port = parseBoundedInteger(env.ELASTIC_PORT ?? '9200', 'ELASTIC_PORT', issues, 1, 65535);
  const node = explicitUrl ?? `http://${host}:${port}`;
  try {
    const url = new URL(node);
    if (!['http:', 'https:'].includes(url.protocol)) {
      issues.push('ELASTICSEARCH_URL must use http or https');
    }
  } catch {
    issues.push('ELASTICSEARCH_URL must be a valid URL');
  }
  const requestTimeoutMs = parseBoundedInteger(
    env.ELASTICSEARCH_TIMEOUT_MS ?? '5000',
    'ELASTICSEARCH_TIMEOUT_MS',
    issues,
    100,
    30000,
  );
  const maxRetries = parseBoundedInteger(
    env.ELASTICSEARCH_MAX_RETRIES ?? '1',
    'ELASTICSEARCH_MAX_RETRIES',
    issues,
    0,
    3,
  );
  if (issues.length) {
    throw new Error(`Search infrastructure configuration invalid: ${issues.join('; ')}`);
  }
  return Object.freeze({
    node,
    requestTimeoutMs,
    maxRetries,
    productAlias: env.ELASTICSEARCH_PRODUCT_ALIAS ?? 'spareparts-products',
  });
}

function parseBoundedInteger(
  raw: string,
  name: string,
  issues: string[],
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max || String(parsed) !== raw) {
    issues.push(`${name} must be an integer between ${min} and ${max}`);
    return min;
  }
  return parsed;
}
