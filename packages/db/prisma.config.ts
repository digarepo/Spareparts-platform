/**
 * Configures Prisma CLI schema and migrations without implicit database credentials.
 *
 * @remarks
 * - Scope: database generation and explicit migration administration.
 * - Authority: the caller-provided DATABASE_URL; no application/admin fallback.
 * - Invariants: generation needs no database connection; migrations require an explicit URL.
 */
import { defineConfig } from 'prisma/config';

const url = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  ...(url ? { datasource: { url } } : {}),
});
