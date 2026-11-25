/**
 * Runs explicit local seed administration and emits credential-free audit receipts.
 *
 * @remarks
 * - Scope: dedicated development/test databases only.
 * - Authority: validated operator inputs and the database principal verified by the runner.
 * - Invariants: no implicit application URL, production execution, destructive reset, or secret logging.
 */
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { getSeedOptions, seedDatabase, seedFailure, SeedSafetyError } from './seed';

const runId = randomUUID();

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--fixtures')) {
    throw new SeedSafetyError(
      'Supported invocation: db:seed, or db:seed:fixtures for explicit development fixtures.',
    );
  }
  const fixtures = args[0] === '--fixtures';
  const options = getSeedOptions(process.env, fixtures);
  console.log(
    JSON.stringify({
      event: 'seed.started',
      runId,
      databaseName: options.databaseName,
      operator: options.operator,
      mode: fixtures ? 'development-fixtures' : 'reference',
    }),
  );
  const db = new PrismaClient({ datasources: { db: { url: options.url } } });
  try {
    return await seedDatabase(db, process.env, fixtures);
  } finally {
    await db.$disconnect();
  }
}

void main()
  .then((receipt) => {
    console.log(JSON.stringify({ event: 'seed.completed', runId, ...receipt }));
  })
  .catch((error: unknown) => {
    console.error(JSON.stringify({ event: 'seed.failed', runId, message: seedFailure(error) }));
    process.exitCode = 1;
  });
