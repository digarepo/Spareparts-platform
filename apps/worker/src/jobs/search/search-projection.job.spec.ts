import { describe, expect, it, vi } from 'vitest';
import { createSearchProductProjectionJob } from './search-projection.job';
import { TenantJobRunner } from '../job-runner';

const product = {
  id: '01J9Z7E3X0V1C2B3N4M5A6S7D8',
  tenantId: 'tenant-a',
  slug: 'brake-pad',
  name: 'Brake Pad',
  status: 'published' as const,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  variants: [],
  taxonomy: [],
};

const context = {
  tenantId: 'tenant-a',
  actorId: 'worker-system',
  scope: 'tenant' as const,
  correlationId: 'corr-search-job',
};

describe('search product projection job', () => {
  it('indexes deterministic documents inside tenant context', async () => {
    const indexDocuments = vi.fn().mockResolvedValue(undefined);
    const job = createSearchProductProjectionJob({ indexDocuments });
    const executed = await new TenantJobRunner().execute(
      job,
      { trigger: 'catalog_updated', indexName: 'products-v1', products: [product] },
      context,
    );
    expect(executed.result?.indexedDocuments).toBe(1);
    expect(indexDocuments).toHaveBeenCalledOnce();
    expect(indexDocuments.mock.calls[0][1][0].productId).toBe(product.id);
  });

  it('fails closed when projection facts cross tenant context', async () => {
    const indexDocuments = vi.fn().mockResolvedValue(undefined);
    const job = createSearchProductProjectionJob({ indexDocuments });
    await expect(
      new TenantJobRunner().execute(
        job,
        {
          trigger: 'catalog_updated',
          indexName: 'products-v1',
          products: [{ ...product, tenantId: 'tenant-b' }],
        },
        context,
      ),
    ).rejects.toThrow('crosses tenant');
    expect(indexDocuments).not.toHaveBeenCalled();
  });

  it('retries retryable indexing failure without duplicating document identity', async () => {
    const indexDocuments = vi
      .fn()
      .mockRejectedValueOnce(new Error('temporary unavailable'))
      .mockResolvedValueOnce(undefined);
    const job = createSearchProductProjectionJob({ indexDocuments });
    const executed = await new TenantJobRunner().execute(
      job,
      { trigger: 'catalog_updated', indexName: 'products-v1', products: [product] },
      context,
    );
    expect(executed.record.attempts).toBe(2);
    expect(indexDocuments).toHaveBeenCalledTimes(2);
    expect(indexDocuments.mock.calls[0][1][0].productId).toBe(
      indexDocuments.mock.calls[1][1][0].productId,
    );
  });
});
