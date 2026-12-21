import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchProjectionSyncService } from './search-projection-sync.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

afterEach(() => vi.restoreAllMocks());

const queueRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'queue-1',
  productId: 'product-1',
  tenantId: 'tenant-1',
  trigger: 'catalog_updated',
  attempts: 0,
  lastError: null,
  enqueuedAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides,
});

function fixture() {
  const db = {
    searchIndexMetadata: {
      findFirst: vi.fn().mockResolvedValue({ version: 3 }),
    },
    searchProjectionQueue: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    product: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  vi.spyOn(AuthContextManager, 'withRlsTransaction').mockImplementation((async (
    _db: unknown,
    work: (tx: unknown) => Promise<unknown>,
  ) => work(db)) as never);
  const adapter = {
    indexProductDocuments: vi.fn(),
    deleteProductDocuments: vi.fn(),
  };
  const service = new SearchProjectionSyncService(
    { db } as never,
    adapter as never,
    { productAlias: 'products' } as never,
    'elasticsearch',
  );
  return { service, db, adapter };
}

function postgresFixture() {
  const db = {
    searchIndexMetadata: { findFirst: vi.fn() },
    searchProjectionQueue: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  const service = new SearchProjectionSyncService(
    { db } as never,
    { indexProductDocuments: vi.fn() } as never,
    { productAlias: 'products' } as never,
    'postgres',
  );
  return { service, db };
}

describe('SearchProjectionSyncService', () => {
  it('never drains the queue under the PostgreSQL provider', async () => {
    const { service, db } = postgresFixture();
    const result = await service.runPass();
    expect(result).toEqual({ claimed: 0, indexed: 0, deleted: 0, skipped: 'postgres_provider' });
    expect(db.searchIndexMetadata.findFirst).not.toHaveBeenCalled();
    expect(db.searchProjectionQueue.findMany).not.toHaveBeenCalled();
    expect(db.searchProjectionQueue.deleteMany).not.toHaveBeenCalled();
  });

  it('does nothing when no search index is active', async () => {
    const { service, db, adapter } = fixture();
    db.searchIndexMetadata.findFirst.mockResolvedValue(null);

    const result = await service.runPass();

    expect(result).toEqual({ claimed: 0, indexed: 0, deleted: 0, skipped: 'no_active_index' });
    expect(db.searchProjectionQueue.findMany).not.toHaveBeenCalled();
    expect(adapter.indexProductDocuments).not.toHaveBeenCalled();
  });

  it('returns a clean pass when the outbox is empty', async () => {
    const { service } = fixture();
    const result = await service.runPass();
    expect(result).toEqual({ claimed: 0, indexed: 0, deleted: 0, skipped: null });
  });

  it('upserts documents for claimed rows and clears them', async () => {
    const { service, db, adapter } = fixture();
    db.searchProjectionQueue.findMany.mockResolvedValue([queueRow()]);
    db.product.findMany.mockResolvedValue([
      {
        id: 'product-1',
        tenantId: 'tenant-1',
        slug: 'slug',
        name: 'Brake pad',
        status: 'published',
        description: null,
        publishedAt: new Date(),
        updatedAt: new Date(),
        taxonomy: [],
        variants: [],
        fitmentEdges: [],
      },
    ]);

    const result = await service.runPass();

    expect(adapter.indexProductDocuments).toHaveBeenCalledWith('products-v3', [
      expect.objectContaining({ productId: 'product-1' }),
    ]);
    expect(adapter.deleteProductDocuments).toHaveBeenCalledWith('products-v3', []);
    expect(db.searchProjectionQueue.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['queue-1'] } },
    });
    expect(result).toEqual({ claimed: 1, indexed: 1, deleted: 0, skipped: null });
  });

  it('purges documents for product_deleted rows without loading facts', async () => {
    const { service, db, adapter } = fixture();
    db.searchProjectionQueue.findMany.mockResolvedValue([queueRow({ trigger: 'product_deleted' })]);

    const result = await service.runPass();

    expect(db.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [] } } }),
    );
    expect(adapter.indexProductDocuments).toHaveBeenCalledWith('products-v3', []);
    expect(adapter.deleteProductDocuments).toHaveBeenCalledWith('products-v3', ['product-1']);
    expect(result.deleted).toBe(1);
  });

  it('purges documents whose product no longer resolves a fact', async () => {
    const { service, db, adapter } = fixture();
    db.searchProjectionQueue.findMany.mockResolvedValue([queueRow()]);
    db.product.findMany.mockResolvedValue([]);

    const result = await service.runPass();

    expect(adapter.indexProductDocuments).toHaveBeenCalledWith('products-v3', []);
    expect(adapter.deleteProductDocuments).toHaveBeenCalledWith('products-v3', ['product-1']);
    expect(result).toMatchObject({ claimed: 1, indexed: 0, deleted: 1 });
  });

  it('marks failed rows and keeps them queued when indexing throws', async () => {
    const { service, db, adapter } = fixture();
    db.searchProjectionQueue.findMany.mockResolvedValue([queueRow()]);
    db.product.findMany.mockResolvedValue([
      {
        id: 'product-1',
        tenantId: 'tenant-1',
        slug: 'slug',
        name: 'Brake pad',
        status: 'published',
        description: null,
        publishedAt: new Date(),
        updatedAt: new Date(),
        taxonomy: [],
        variants: [],
        fitmentEdges: [],
      },
    ]);
    adapter.indexProductDocuments.mockRejectedValue(new Error('cluster unavailable'));

    await expect(service.runPass()).rejects.toThrow('cluster unavailable');

    expect(db.searchProjectionQueue.deleteMany).not.toHaveBeenCalled();
    expect(db.searchProjectionQueue.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['queue-1'] } },
      data: { attempts: { increment: 1 }, lastError: 'cluster unavailable' },
    });
  });

  it('does not claim rows that exhausted the retry budget', async () => {
    const { service, db } = fixture();
    await service.runPass();
    expect(db.searchProjectionQueue.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { attempts: { lt: 5 } } }),
    );
  });
});
