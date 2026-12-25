import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Loads the dev-only e2e credentials written by
 * tooling/provision-e2e-accounts.mjs. Suites that need them skip with a
 * clear message when provisioning has not run.
 */

export interface E2ECredentials {
  merchantEmail: string;
  merchantOpsEmail?: string;
  adminEmail: string;
  password: string;
  adminTotpSecret: string;
}

export function loadE2ECredentials(): E2ECredentials | null {
  try {
    const path = join(process.cwd(), 'e2e', '.env.local');
    const entries = Object.fromEntries(
      readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => line.includes('=') && !line.startsWith('#'))
        .map((line) => {
          const index = line.indexOf('=');
          return [line.slice(0, index), line.slice(index + 1)];
        }),
    );
    if (!entries.E2E_PASSWORD) return null;
    return {
      merchantEmail: entries.E2E_MERCHANT_EMAIL,
      merchantOpsEmail: entries.E2E_MERCHANT_OPS_EMAIL || undefined,
      adminEmail: entries.E2E_ADMIN_EMAIL,
      password: entries.E2E_PASSWORD,
      adminTotpSecret: entries.E2E_ADMIN_TOTP_SECRET,
    };
  } catch {
    return null;
  }
}
