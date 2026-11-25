import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from './client';

const constructors = vi.hoisted(() => ({
  adapter: vi.fn(function () {}),
  client: vi.fn(function () {}),
}));

vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: constructors.adapter }));
vi.mock('@prisma/client', () => ({ PrismaClient: constructors.client }));

const url = 'postgresql://fixture:fixture@localhost/client_test';

beforeEach(() => vi.clearAllMocks());

describe('explicit PostgreSQL client construction', () => {
  it.each([
    undefined,
    '',
    'not-a-url',
    'mysql://localhost/client_test',
    'postgresql://localhost/client_test',
    'postgresql://fixture:fixture@localhost',
  ])('rejects missing or invalid connection configuration: %s', (value) => {
    expect(() => createPrismaClient(value)).toThrow('PostgreSQL connection URL');
    expect(constructors.adapter).not.toHaveBeenCalled();
  });

  it('constructs bounded pools without disabling TLS verification', () => {
    createPrismaClient(url);
    expect(constructors.adapter).toHaveBeenCalledWith(
      {
        connectionString: url,
        max: 10,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 300000,
      },
      { schema: 'public' },
    );
    expect(constructors.client).toHaveBeenCalledWith({ adapter: expect.anything() });
  });

  it('preserves explicit schema and legacy connection limits', () => {
    const connectionString = `${url}?schema=custom&connection_limit=1&connect_timeout=3&max_idle_connection_lifetime=90`;
    createPrismaClient(connectionString);
    expect(constructors.adapter).toHaveBeenCalledWith(
      {
        connectionString,
        max: 1,
        connectionTimeoutMillis: 3000,
        idleTimeoutMillis: 90000,
      },
      { schema: 'custom' },
    );
  });

  it.each(['0', '-1', 'NaN', '1.5', 'Infinity'])(
    'rejects invalid connection limits: %s',
    (limit) => {
      expect(() => createPrismaClient(`${url}?connection_limit=${limit}`)).toThrow();
      expect(constructors.adapter).not.toHaveBeenCalled();
    },
  );

  it('rejects incompatible legacy pool timeouts and empty schemas before construction', () => {
    expect(() => createPrismaClient(`${url}?pool_timeout=10&connect_timeout=5`)).toThrow(
      'pool_timeout must match connect_timeout',
    );
    expect(() => createPrismaClient(`${url}?schema=`)).toThrow('Invalid PostgreSQL schema');
    expect(constructors.adapter).not.toHaveBeenCalled();
  });

  it('does not expose credentials in configuration errors', () => {
    expect(() =>
      createPrismaClient(
        'postgresql://private-user:private-password@localhost/test?connection_limit=bad',
      ),
    ).toThrow('Invalid PostgreSQL connection_limit');
    try {
      createPrismaClient(
        'postgresql://private-user:private-password@localhost/test?connection_limit=bad',
      );
    } catch (error) {
      expect(String(error)).not.toMatch(/private-user|private-password/);
    }
  });
});
