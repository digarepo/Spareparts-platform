/**
 * Runs the demonstration marketplace seeding against an explicitly confirmed
 * local development database.
 *
 * @remarks
 * The merchant password is operator-supplied and never logged, matching the
 * seed safety posture; nothing in this runner infers application credentials.
 */
import { randomUUID } from 'node:crypto';
import { createPrismaClient } from '../client';
import { getSeedOptions, seedFailure, SeedSafetyError } from './options';
import { seedDemoMarketplace } from './demo-catalog';

const runId = randomUUID();

async function main() {
  const options = getSeedOptions(process.env, false);
  const merchantPassword = process.env.SEED_MERCHANT_PASSWORD ?? '';
  if (merchantPassword.length < 12) {
    throw new SeedSafetyError(
      'Demo seeding requires SEED_MERCHANT_PASSWORD with at least 12 characters.',
    );
  }
  console.log(
    JSON.stringify({
      event: 'seed.started',
      runId,
      databaseName: options.databaseName,
      operator: options.operator,
      mode: 'demo-marketplace',
    }),
  );
  const db = createPrismaClient(options.url);
  try {
    return await seedDemoMarketplace(db, {
      operator: options.operator,
      merchantPassword,
    });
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
