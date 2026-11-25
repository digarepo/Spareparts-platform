import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';

const databaseUrl = process.env.SEED_DATABASE_URL;
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

describe('Fresh database security foundations', () => {
  let admin: PrismaClient;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error('SEED_DATABASE_URL is required for bootstrap verification');
    admin = createPrismaClient(databaseUrl);
    await admin.$connect();
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  it('runs assertions with a restricted application login, not an RLS bypass role', async () => {
    const [role] = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user
    `;
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('generates unique canonical ULIDs with the current millisecond timestamp', async () => {
    const [{ timestamp: before }] = await admin.$queryRaw<{ timestamp: bigint }[]>`
      SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS timestamp
    `;
    const ids = await admin.$queryRaw<{ id: string }[]>`
      SELECT public.generate_ulid() AS id FROM generate_series(1, 512)
    `;
    const [{ timestamp: after }] = await admin.$queryRaw<{ timestamp: bigint }[]>`
      SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS timestamp
    `;
    expect(new Set(ids.map(({ id }) => id)).size).toBe(512);
    for (const { id } of ids) {
      expect(id).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
      const timestamp = [...id.slice(0, 10)].reduce(
        (value, char) => value * 32 + alphabet.indexOf(char),
        0,
      );
      expect(BigInt(timestamp)).toBeGreaterThanOrEqual(before);
      expect(BigInt(timestamp)).toBeLessThanOrEqual(after);
    }
  });

  it('denies supervisory access when context is absent', async () => {
    const [result] = await prisma.$queryRaw<{ allowed: boolean }[]>`
      SELECT app.validate_supervisory_session() AS allowed
    `;
    expect(result?.allowed).toBe(false);
  });

  it('does not trust a claimed platform actor without supervisory role membership', async () => {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.actor_kind', 'platform', true)`;
      await tx.$executeRaw`SELECT set_config('app.supervisory_mode', 'true', true)`;
      const [result] = await tx.$queryRaw<{ allowed: boolean }[]>`
        SELECT app.validate_supervisory_session() AS allowed
      `;
      expect(result?.allowed).toBe(false);
    });
  });

  it('does not expose cross-tenant inventory summaries to the application role', async () => {
    await expect(
      prisma.$queryRaw`SELECT * FROM public.get_all_inventory_summary()`,
    ).rejects.toThrow(/permission denied/);
  });
});
