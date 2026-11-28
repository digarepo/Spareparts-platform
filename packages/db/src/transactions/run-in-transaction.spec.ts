import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { runInTransaction } from './run-in-transaction';

describe('caller-owned transaction execution', () => {
  it('uses the supplied client and preserves explicit transaction settings', async () => {
    const transaction = vi.fn().mockResolvedValue('committed');
    const client = { $transaction: transaction } as unknown as PrismaClient;
    const operation = vi.fn();
    await expect(
      runInTransaction(client, operation, { timeout: 7500, maxWait: 3000 }),
    ).resolves.toBe('committed');
    expect(transaction).toHaveBeenCalledWith(operation, {
      isolationLevel: 'Serializable',
      timeout: 7500,
      maxWait: 3000,
    });
  });

  it('propagates the original failure without logging database details', async () => {
    const failure = new Error('sensitive database connection details');
    const client = { $transaction: vi.fn().mockRejectedValue(failure) } as unknown as PrismaClient;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(runInTransaction(client, vi.fn())).rejects.toBe(failure);
      expect(log).toHaveBeenCalledWith('Transaction failed', {
        errorName: 'Error',
        isolationLevel: 'Serializable',
        timeout: 5000,
        maxWait: 2000,
      });
    } finally {
      log.mockRestore();
    }
  });
});
