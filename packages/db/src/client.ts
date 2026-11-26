/**
 * Constructs explicitly owned PostgreSQL clients with bounded connection pools.
 *
 * @remarks
 * - Scope: database infrastructure, not authorization or tenant selection.
 * - Authority: the supplied connection URL and PostgreSQL role permissions.
 * - Invariants: no implicit connection URL, global client, or weakened TLS verification.
 */
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Creates a PostgreSQL client without opening a connection or changing database privileges.
 *
 * @param connectionString - Explicit application, test, or administrative connection URL.
 * @returns An independently owned client that its caller must disconnect.
 * @throws {Error} If the URL or a supported legacy pool setting is invalid.
 *
 * @remarks
 * - RLS context must still be established inside each transaction by existing helpers.
 * - Preserves schema, connection_limit, connect_timeout, and idle lifetime URL settings.
 * - Separate v6 acquisition and connection timeouts cannot map to one pg driver timeout.
 *
 * @example
 * ```ts
 * const client = createPrismaClient(process.env.DATABASE_URL);
 * try {
 *   await withRlsTransaction(client, context, operation);
 * } finally {
 *   await client.$disconnect();
 * }
 * ```
 */
export function createPrismaClient(connectionString: string | undefined): PrismaClient {
  let url: URL;
  try {
    if (!connectionString) throw new Error();
    url = new URL(connectionString);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname ||
      !url.username ||
      !url.pathname.slice(1)
    ) {
      throw new Error();
    }
  } catch {
    throw new Error('An explicit PostgreSQL connection URL is required');
  }

  const integerSetting = (key: string, fallback: number): number => {
    const value = url.searchParams.get(key);
    if (value === null) return fallback;
    if (
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) <= 0 ||
      Number(value) > 2147483
    ) {
      throw new Error(`Invalid PostgreSQL ${key}`);
    }
    return Number(value);
  };

  const connectionTimeout = integerSetting('connect_timeout', 5);
  if (
    url.searchParams.has('pool_timeout') &&
    integerSetting('pool_timeout', connectionTimeout) !== connectionTimeout
  ) {
    throw new Error('PostgreSQL pool_timeout must match connect_timeout with the pg adapter');
  }
  const schema = url.searchParams.get('schema') ?? 'public';
  if (!schema) throw new Error('Invalid PostgreSQL schema');

  const adapter = new PrismaPg(
    {
      connectionString,
      max: integerSetting('connection_limit', 10),
      connectionTimeoutMillis: connectionTimeout * 1000,
      idleTimeoutMillis: integerSetting('max_idle_connection_lifetime', 300) * 1000,
    },
    { schema },
  );
  return new PrismaClient({ adapter });
}
