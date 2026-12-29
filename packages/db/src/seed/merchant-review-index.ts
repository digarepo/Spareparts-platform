/**
 * Runs the merchant review fixture seeding against an explicitly confirmed
 * local development database.
 *
 * @remarks
 * Merchant and staff passwords are operator-supplied and never logged,
 * matching the seed safety posture; nothing in this runner infers
 * application credentials.
 */
import { randomUUID } from 'node:crypto';
import { createPrismaClient } from '../client';
import { getSeedOptions, seedFailure, SeedSafetyError } from './options';
import { seedMerchantReview } from './merchant-review';

const runId = randomUUID();

async function main() {
  const options = getSeedOptions(process.env, false);
  const merchantPassword = process.env.SEED_MERCHANT_PASSWORD ?? '';
  const staffPassword = process.env.SEED_STAFF_PASSWORD ?? '';
  if (merchantPassword.length < 12 || staffPassword.length < 12) {
    throw new SeedSafetyError(
      'Merchant review seeding requires SEED_MERCHANT_PASSWORD and SEED_STAFF_PASSWORD with at least 12 characters each.',
    );
  }
  console.log(
    JSON.stringify({
      event: 'seed.started',
      runId,
      databaseName: options.databaseName,
      operator: options.operator,
      mode: 'merchant-review',
    }),
  );
  const db = createPrismaClient(options.url);
  try {
    return await seedMerchantReview(db, {
      operator: options.operator,
      merchantPassword,
      staffPassword,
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
