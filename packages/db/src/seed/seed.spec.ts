import { describe, expect, it, vi } from 'vitest';
import type { Prisma, PrismaClient } from '@prisma/client';
import { getSeedOptions, seedDatabase, seedFailure } from './seed';
import { developmentFixtures, seedDevelopmentFixtures } from './fixtures';

const env = {
  NODE_ENV: 'test',
  SEED_DATABASE_URL: 'postgresql://seed:private-value@127.0.0.1:5544/test_seed',
  SEED_CONFIRM_DATABASE: 'test_seed',
  SEED_OPERATOR: 'local-operator',
};

function database() {
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        { databaseName: 'test_seed', databaseUser: 'migration-role', canSeed: true },
      ]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    productStatus: { createMany: vi.fn().mockResolvedValue({ count: 3 }) },
    cartStatus: { createMany: vi.fn().mockResolvedValue({ count: 5 }) },
    orderStatus: { createMany: vi.fn().mockResolvedValue({ count: 6 }) },
  };
  const client = {
    $transaction: vi.fn(async (work: (value: typeof tx) => Promise<unknown>) => work(tx)),
  };
  return { tx, client: client as unknown as PrismaClient };
}

describe('development seed boundaries', () => {
  it('requires an explicit development or test environment', () => {
    for (const NODE_ENV of ['production', '', 'staging']) {
      expect(() => getSeedOptions({ ...env, NODE_ENV })).toThrow(/development or test/);
    }
  });

  it('requires a separate seed URL instead of falling back to the application URL', () => {
    expect(() =>
      getSeedOptions({ ...env, SEED_DATABASE_URL: '', DATABASE_URL: env.SEED_DATABASE_URL }),
    ).toThrow(/SEED_DATABASE_URL/);
  });

  it('rejects remote hosts, other protocols, and non-public schemas', () => {
    for (const SEED_DATABASE_URL of [
      'postgresql://seed:private-value@example.test/test_seed',
      'https://localhost/test_seed',
      `${env.SEED_DATABASE_URL}?schema=private`,
      `${env.SEED_DATABASE_URL}?schema=public&schema=private`,
      `${env.SEED_DATABASE_URL}?host=remote.example.test`,
    ]) {
      expect(() => getSeedOptions({ ...env, SEED_DATABASE_URL })).toThrow();
    }
  });

  it('rejects databases without a dedicated development/test name even when confirmed', () => {
    expect(() =>
      getSeedOptions({
        ...env,
        SEED_DATABASE_URL: 'postgresql://seed:private-value@localhost/spareparts',
        SEED_CONFIRM_DATABASE: 'spareparts',
      }),
    ).toThrow(/dedicated database/);
  });

  it('keeps fixture identifiers canonical, deterministic, and distinct', () => {
    const ids = developmentFixtures.sellers.flatMap((seller) => [
      seller.tenantId,
      seller.productId,
      seller.variantId,
      seller.inventoryId,
    ]);
    ids.push(developmentFixtures.customer.identityId, developmentFixtures.customer.accountId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
  });

  it('rejects fixture initialization before complete bootstrap without context or data writes', async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([{ ready: false }]), $executeRaw: vi.fn() };
    const options = getSeedOptions(
      { ...env, SEED_CUSTOMER_PASSWORD: 'fixture-only-private-value' },
      true,
    );
    if (!options.fixtures) throw new Error('Fixture configuration is required for this test');
    await expect(
      seedDevelopmentFixtures(tx as unknown as Prisma.TransactionClient, options, 'migration-role'),
    ).rejects.toThrow(/complete database\/RLS bootstrap/);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('requires exact database confirmation and an attributable operator', () => {
    expect(() => getSeedOptions({ ...env, SEED_CONFIRM_DATABASE: 'another_database' })).toThrow(
      /confirm/,
    );
    expect(() => getSeedOptions({ ...env, SEED_OPERATOR: '' })).toThrow(/operator/);
  });

  it('requires an explicit password for development customer fixtures', () => {
    expect(() => getSeedOptions(env, true)).toThrow(/SEED_CUSTOMER_PASSWORD/);
    expect(
      getSeedOptions({ ...env, SEED_CUSTOMER_PASSWORD: 'fixture-only-private-value' }, true)
        .fixtures,
    ).toBe(true);
  });

  it('does not connect or start a transaction when configuration is unsafe', async () => {
    const { client } = database();
    await expect(seedDatabase(client, { ...env, NODE_ENV: 'production' })).rejects.toThrow();
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('rejects application logins and mismatched actual databases before writing', async () => {
    for (const principal of [
      { databaseName: 'test_seed', databaseUser: 'application', canSeed: false },
      { databaseName: 'another_database', databaseUser: 'migration-role', canSeed: true },
    ]) {
      const { tx, client } = database();
      tx.$queryRaw.mockResolvedValue([principal]);
      await expect(seedDatabase(client, env)).rejects.toThrow();
      expect(tx.productStatus.createMany).not.toHaveBeenCalled();
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    }
  });

  it('creates only missing reference rows without updating business data', async () => {
    const { tx, client } = database();
    const result = await seedDatabase(client, env);
    expect(result).toEqual({
      databaseName: 'test_seed',
      databaseUser: 'migration-role',
      operator: 'local-operator',
      mode: 'reference',
      created: { productStatuses: 3, cartStatuses: 5, orderStatuses: 6 },
    });
    for (const delegate of [tx.productStatus, tx.cartStatus, tx.orderStatus]) {
      expect(delegate.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ skipDuplicates: true }),
      );
    }
    expect(JSON.stringify(result)).not.toContain('private-value');
  });

  it('reports repeat runs without resetting customized lookup values', async () => {
    const { tx, client } = database();
    for (const delegate of [tx.productStatus, tx.cartStatus, tx.orderStatus]) {
      delegate.createMany.mockResolvedValue({ count: 0 });
    }
    expect((await seedDatabase(client, env)).created).toEqual({
      productStatuses: 0,
      cartStatuses: 0,
      orderStatuses: 0,
    });
  });

  it('propagates transaction failures without attempting a partial fallback', async () => {
    const { tx, client } = database();
    tx.cartStatus.createMany.mockRejectedValue(new Error('database failure'));
    await expect(seedDatabase(client, env)).rejects.toThrow('database failure');
    expect(tx.orderStatus.createMany).not.toHaveBeenCalled();
  });

  it('redacts connection details and arbitrary database messages from CLI failures', () => {
    expect(seedFailure(new Error(env.SEED_DATABASE_URL))).not.toContain('private-value');
    expect(seedFailure({ code: 'P1001', message: env.SEED_DATABASE_URL })).toBe(
      'Database operation failed (P1001).',
    );
  });
});
