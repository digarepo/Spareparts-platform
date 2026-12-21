/**
 * Initializes local reference data separately from explicitly requested development fixtures.
 *
 * @remarks
 * - Scope: confirmed local development/test databases, never production configuration.
 * - Authority: repository development defaults and a verified privileged PostgreSQL principal.
 * - Invariants: inserts only missing lookups, preserves operator customizations, and commits atomically.
 */
import type { PrismaClient } from '@prisma/client';
import { getSeedOptions, SeedSafetyError } from './options';
import { seedDevelopmentFixtures } from './fixtures';
export { getSeedOptions, seedFailure, SeedSafetyError } from './options';

/** Records attributable seed results without connection strings or credentials. */
export interface SeedReceipt {
  databaseName: string;
  databaseUser: string;
  operator: string;
  mode: 'reference' | 'development-fixtures';
  created: Record<string, number>;
}

/**
 * Seeds development reference rows and, only when requested, isolated business fixtures.
 *
 * @param db - Explicit administration client; ordinary application logins are rejected.
 * @param env - Required environment, operator, and exact target confirmation.
 * @param fixtures - Explicit opt-in to synthetic tenant/customer/catalog/inventory fixtures.
 * @returns Counts of committed inserts and the actual database principal for audit retention.
 * @throws {SeedSafetyError} When the target, principal, or fixture identifiers are unsafe.
 * @throws {Error} When any database operation fails; the entire transaction rolls back.
 * @example
 * const receipt = await seedDatabase(administrationClient, process.env);
 */
export async function seedDatabase(
  db: PrismaClient,
  env: NodeJS.ProcessEnv,
  fixtures = false,
): Promise<SeedReceipt> {
  const options = getSeedOptions(env, fixtures);
  return db.$transaction(
    async (tx) => {
      const [principal] = await tx.$queryRaw<
        {
          databaseName: string;
          databaseUser: string;
          canSeed: boolean;
        }[]
      >`
      SELECT current_database() AS "databaseName", session_user AS "databaseUser",
             (rolsuper OR rolbypassrls) AS "canSeed"
      FROM pg_catalog.pg_roles WHERE rolname = current_user
    `;
      if (!principal?.canSeed || principal.databaseName !== options.databaseName) {
        throw new SeedSafetyError(
          'A privileged administration login to the confirmed database is required.',
        );
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('spareparts-development-seed-v1'))`;
      const productStatuses = await tx.productStatus.createMany({
        data: [
          { code: 'draft', label: 'Draft', isPublic: false, isOrderable: false },
          { code: 'published', label: 'Published', isPublic: true, isOrderable: true },
          { code: 'inactive', label: 'Inactive', isPublic: false, isOrderable: false },
        ],
        skipDuplicates: true,
      });
      const cartStatuses = await tx.cartStatus.createMany({
        data: ['active', 'converted', 'expired', 'abandoned', 'deleted'].map((code, sortOrder) => ({
          code,
          label: code,
          sortOrder,
          isModifiable: code === 'active',
          isConvertible: code === 'active',
          isDeleted: code === 'deleted',
        })),
        skipDuplicates: true,
      });
      // Mirrors ops/reference-data.sql exactly: the blueprint Domain N
      // vocabulary (in_progress, completed, failed) coexists with the inert
      // legacy processing/delivered rows nothing references.
      const orderStatuses = await tx.orderStatus.createMany({
        data: [
          {
            code: 'pending',
            sortOrder: 0,
            isModifiable: true,
            isTerminal: false,
            allowsAddressUpdates: true,
          },
          {
            code: 'confirmed',
            sortOrder: 1,
            isModifiable: true,
            isTerminal: false,
            allowsAddressUpdates: true,
          },
          {
            code: 'processing',
            sortOrder: 2,
            isModifiable: false,
            isTerminal: false,
            allowsAddressUpdates: false,
          },
          {
            code: 'in_progress',
            sortOrder: 2,
            isModifiable: true,
            isTerminal: false,
            allowsAddressUpdates: false,
          },
          {
            code: 'shipped',
            sortOrder: 3,
            isModifiable: false,
            isTerminal: false,
            allowsAddressUpdates: false,
          },
          {
            code: 'delivered',
            sortOrder: 4,
            isModifiable: false,
            isTerminal: true,
            allowsAddressUpdates: false,
          },
          {
            code: 'completed',
            sortOrder: 4,
            isModifiable: false,
            isTerminal: true,
            allowsAddressUpdates: false,
          },
          {
            code: 'cancelled',
            sortOrder: 5,
            isModifiable: false,
            isTerminal: true,
            allowsAddressUpdates: false,
          },
          {
            code: 'failed',
            sortOrder: 6,
            isModifiable: true,
            isTerminal: false,
            allowsAddressUpdates: false,
          },
        ].map((row) => ({ ...row, label: row.code })),
        skipDuplicates: true,
      });
      const created: Record<string, number> = {
        productStatuses: productStatuses.count,
        cartStatuses: cartStatuses.count,
        orderStatuses: orderStatuses.count,
      };
      if (options.fixtures) {
        const published = await tx.productStatus.findUnique({ where: { code: 'published' } });
        if (!published?.isPublic || !published.isOrderable) {
          throw new SeedSafetyError(
            'Published lookup policy differs from development fixture requirements; it is not overwritten.',
          );
        }
        Object.assign(created, await seedDevelopmentFixtures(tx, options, principal.databaseUser));
      }
      return {
        databaseName: principal.databaseName,
        databaseUser: principal.databaseUser,
        operator: options.operator,
        mode: options.fixtures ? 'development-fixtures' : 'reference',
        created,
      };
    },
    { timeout: 30_000 },
  );
}
