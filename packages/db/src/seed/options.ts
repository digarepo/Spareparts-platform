/**
 * Defines fail-closed boundaries for local development database initialization.
 *
 * @remarks
 * - Scope: development/test administration, never production provisioning.
 * - Authority: an explicit target confirmation and the verified database login.
 * - Invariants: application credentials are not inferred and secrets are never logged.
 */
import { URL } from 'node:url';

/** Identifies an actionable seed-safety failure without exposing connection details. */
export class SeedSafetyError extends Error {}

/** Carries validated local seed inputs; connection and password fields remain private to the runner. */
export type SeedOptions = {
  url: string;
  databaseName: string;
  operator: string;
} & ({ fixtures: false } | { fixtures: true; customerPassword: string });

/**
 * Validates an explicitly confirmed local development/test seed target.
 *
 * @param env - Explicit operator inputs, not an application-connection fallback.
 * @param fixtures - Whether tenant/business fixtures were explicitly requested.
 * @returns Validated inputs; callers must not serialize this object.
 * @throws {SeedSafetyError} When environment, target, attribution, or fixture inputs are unsafe.
 * @example
 * getSeedOptions(process.env);
 */
export function getSeedOptions(env: NodeJS.ProcessEnv, fixtures = false): SeedOptions {
  if (!['development', 'test'].includes(env.NODE_ENV ?? '')) {
    throw new SeedSafetyError('Seeding requires an explicit development or test environment.');
  }
  const url = env.SEED_DATABASE_URL;
  if (!url)
    throw new SeedSafetyError('SEED_DATABASE_URL is required; application URLs are not inferred.');
  let target: URL;
  let databaseName: string;
  try {
    target = new URL(url);
    databaseName = decodeURIComponent(target.pathname.slice(1));
  } catch {
    throw new SeedSafetyError('SEED_DATABASE_URL must be a valid PostgreSQL connection URL.');
  }
  const parameters = [...target.searchParams];
  if (
    !['postgres:', 'postgresql:'].includes(target.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    parameters.length > 1 ||
    parameters.some(([key, value]) => key !== 'schema' || value !== 'public')
  ) {
    throw new SeedSafetyError(
      'Seeding supports only local PostgreSQL targets using the public schema.',
    );
  }
  if (!/(^|[_-])(dev|development|test)([_-]|$)/i.test(databaseName)) {
    throw new SeedSafetyError('Use a dedicated database with a dev or test name.');
  }
  if (env.SEED_CONFIRM_DATABASE !== databaseName) {
    throw new SeedSafetyError('Explicitly confirm the target using SEED_CONFIRM_DATABASE.');
  }
  const operator = env.SEED_OPERATOR ?? '';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,127}$/.test(operator)) {
    throw new SeedSafetyError('An attributable operator identifier is required in SEED_OPERATOR.');
  }
  if (fixtures) {
    const customerPassword = env.SEED_CUSTOMER_PASSWORD;
    if (!customerPassword || customerPassword.length < 12) {
      throw new SeedSafetyError(
        'Fixture mode requires SEED_CUSTOMER_PASSWORD with at least 12 characters.',
      );
    }
    return { url, databaseName, operator, fixtures: true, customerPassword };
  }
  return { url, databaseName, operator, fixtures: false };
}

/**
 * Formats a CLI failure without disclosing credentials, SQL parameters, or arbitrary error messages.
 *
 * @param error - Failure caught at the command boundary.
 * @returns A safe diagnostic suitable for operator logs.
 * @example
 * seedFailure(new Error('private connection details'));
 */
export function seedFailure(error: unknown): string {
  if (error instanceof SeedSafetyError) return error.message;
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^P[0-9]{4}$/.test(code)
    ? `Database operation failed (${code}).`
    : 'Seed operation failed; inspect the target before retrying. Private error details are suppressed.';
}
