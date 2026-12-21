import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException, ConflictException } from '@nestjs/common';
import { generateULID } from '@spareparts/contracts';
import { SearchAdminService } from './search-admin.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
const auth = { scope: 'platform', accountId: generateULID() } as AuthContext;
const context = { correlationId: 'search-governance-test' } as never;
afterEach(() => vi.restoreAllMocks());
function fixture(permissions = ['view:search-governance', 'act:search-governance']) {
  const metadata = {
    id: generateULID(),
    indexName: 'products',
    entityType: 'product',
    version: 3,
    mappingHash: 'mapping',
    active: false,
    rebuildState: 'building',
    createdAt: new Date(),
    lastRebuildAt: null,
  };
  const db = {
    $executeRaw: vi.fn(),
    searchRelevanceConfig: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
      create: vi.fn().mockImplementation(async ({ data }) => data),
    },
    searchAuditLog: { create: vi.fn().mockImplementation(async ({ data }) => data) },
    searchIndexMetadata: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue({ version: 2 }),
      create: vi.fn().mockResolvedValue(metadata),
      findUnique: vi.fn().mockResolvedValue(metadata),
      updateMany: vi.fn(),
      update: vi.fn().mockResolvedValue({ ...metadata, active: true, rebuildState: 'ready' }),
      delete: vi.fn().mockResolvedValue(metadata),
    },
    product: { findMany: vi.fn().mockResolvedValue([]) },
    searchProjectionQueue: { deleteMany: vi.fn() },
  };
  vi.spyOn(AuthContextManager, 'withRlsTransaction').mockImplementation((async (
    _db: unknown,
    work: (tx: unknown) => Promise<unknown>,
  ) => work(db)) as never);
  const adapter = {
    ping: vi.fn(),
    productMappingHash: vi.fn().mockReturnValue('mapping'),
    createProductIndex: vi.fn(),
    indexProductDocuments: vi.fn(),
    countIndexDocuments: vi.fn().mockResolvedValue(0),
    swapProductIndexAlias: vi.fn(),
    deleteIndex: vi.fn(),
  };
  const service = new SearchAdminService(
    { db } as never,
    adapter as never,
    { productAlias: 'products' } as never,
    { invalidate: vi.fn() } as never,
    { getAuthorizationContext: vi.fn().mockResolvedValue({ permissions }) } as never,
    { loadFacts: vi.fn().mockResolvedValue([]) } as never,
    'elasticsearch',
  );
  return { service, db, adapter };
}

function postgresProviderFixture(options: { pingFails?: boolean } = {}) {
  const db = {
    searchIndexMetadata: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(null),
    },
  };
  const ping = options.pingFails
    ? vi.fn().mockRejectedValue(new Error('down'))
    : vi.fn().mockResolvedValue(undefined);
  const service = new SearchAdminService(
    { db } as never,
    { ping } as never,
    { productAlias: 'products' } as never,
    { invalidate: vi.fn() } as never,
    {
      getAuthorizationContext: vi.fn().mockResolvedValue({
        permissions: ['view:search-governance', 'act:search-governance'],
      }),
    } as never,
    { loadFacts: vi.fn() } as never,
    'postgres',
  );
  return { service, db };
}
const request = {
  reason: 'Approved product rebuild',
  expectedIndexName: 'products',
  expectedVersion: 3,
  confirmation: 'REINDEX products v3',
};
describe('SearchAdminService governance boundary', () => {
  it('denies every protected operation before reading or mutating data', async () => {
    const { service, db, adapter } = fixture([]);
    for (const operation of [
      () => service.indexStatus(auth),
      () => service.listConfiguration({}, auth),
      () => service.upsertSynonyms({}, auth, context),
      () => service.upsertWeights({}, auth, context),
      () => service.reindex(request, auth, context),
    ])
      await expect(operation()).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.searchRelevanceConfig.findMany).not.toHaveBeenCalled();
    expect(adapter.ping).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
  it('rejects tenant callers and keeps view-only access read-only', async () => {
    const { service } = fixture(['view:search-governance']);
    await expect(service.indexStatus({ ...auth, scope: 'tenant' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.reindex(request, auth, context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect((await service.indexStatus(auth)).reindexTarget).toEqual({
      indexName: 'products',
      version: 3,
      physicalIndexName: 'products-v3',
      building: false,
    });
  });
  it('bounds configuration reads and scopes them to the selected tenant', async () => {
    const { service, db } = fixture();
    const tenantId = generateULID();
    expect(await service.listConfiguration({ scope: 'tenant', tenantId }, auth)).toEqual({
      configurations: [],
      hasMore: false,
    });
    expect(db.searchRelevanceConfig.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { scopeType: 'tenant', tenantId, status: 'active' },
        take: 101,
      }),
    );
    await expect(service.listConfiguration({ scope: 'global', tenantId }, auth)).rejects.toThrow();
  });
  it('returns audit and correlation references atomically with configuration versions', async () => {
    const { service, db } = fixture();
    const result = await service.upsertSynonyms(
      {
        scope: 'global',
        key: 'brakes',
        terms: ['brake', 'braking'],
        reason: 'Approved synonym group',
      },
      auth,
      context,
    );
    expect(result.version).toBe(1);
    expect(result.correlationId).toBe('search-governance-test');
    expect(db.searchAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: result.auditReference,
        changeType: 'synonym_updated',
        actorId: auth.accountId,
      }),
    });
    expect(db.$executeRaw).toHaveBeenCalledOnce();
  });
  it('rejects missing typed confirmation and stale reindex targets without external effects', async () => {
    const { service, db, adapter } = fixture();
    await expect(
      service.reindex({ ...request, confirmation: 'wrong' }, auth, context),
    ).rejects.toThrow();
    expect(db.$executeRaw).not.toHaveBeenCalled();
    await expect(
      service.reindex(
        { ...request, expectedVersion: 2, confirmation: 'REINDEX products v2' },
        auth,
        context,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.searchIndexMetadata.create).not.toHaveBeenCalled();
    expect(adapter.createProductIndex).not.toHaveBeenCalled();
  });
  it('rejects concurrent rebuilds and audits a successful exact-target rebuild', async () => {
    const { service, db, adapter } = fixture();
    db.searchIndexMetadata.count.mockResolvedValueOnce(1);
    await expect(service.reindex(request, auth, context)).rejects.toBeInstanceOf(ConflictException);
    const result = await service.reindex(request, auth, context);
    expect(result).toMatchObject({
      indexName: 'products-v3',
      version: 3,
      state: 'ready',
      correlationId: 'search-governance-test',
    });
    expect(adapter.swapProductIndexAlias).toHaveBeenCalledWith('products', 'products-v3');
    expect(db.searchAuditLog.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        id: result.auditReference,
        changeType: 'index_rebuild_completed',
      }),
    });
  });

  it('supersedes only queue rows enqueued before the build so concurrent writes survive', async () => {
    // Provider-transition safety: catalog writes that commit while the
    // reindex scan runs enqueue rows after the build started. The completion
    // step must never delete those rows — the next sync pass reprojects them
    // into the freshly activated index.
    const { service, db } = fixture();
    await service.reindex(request, auth, context);
    expect(db.searchProjectionQueue.deleteMany).toHaveBeenCalledTimes(1);
    const argument = db.searchProjectionQueue.deleteMany.mock.calls[0]?.[0] as {
      where: { enqueuedAt: { lt: Date } };
    };
    expect(argument.where.enqueuedAt.lt).toBeInstanceOf(Date);
    expect(argument.where.enqueuedAt.lt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  describe('governed index drop', () => {
    const dropRequest = {
      reason: 'Reclaim inactive projection storage',
      expectedIndexName: 'products',
      expectedVersion: 2,
      confirmation: 'DROP products v2',
    };
    const inactiveRow = {
      id: generateULID(),
      indexName: 'products',
      entityType: 'product',
      version: 2,
      mappingHash: 'mapping',
      active: false,
      rebuildState: 'ready',
      droppedAt: null,
      createdAt: new Date(),
      lastRebuildAt: new Date(),
    };

    it('rejects wrong confirmation before any external effect', async () => {
      const { service, db, adapter } = fixture();
      await expect(
        service.dropIndex({ ...dropRequest, confirmation: 'wrong' }, auth, context),
      ).rejects.toThrow();
      expect(adapter.deleteIndex).not.toHaveBeenCalled();
      expect(db.searchIndexMetadata.update).not.toHaveBeenCalled();
    });

    it('rejects unregistered, active, building, and already-dropped versions', async () => {
      const { service, db, adapter } = fixture();
      db.searchIndexMetadata.findFirst.mockResolvedValueOnce(null);
      await expect(service.dropIndex(dropRequest, auth, context)).rejects.toBeInstanceOf(
        ConflictException,
      );
      db.searchIndexMetadata.findFirst.mockResolvedValueOnce({ ...inactiveRow, active: true });
      await expect(service.dropIndex(dropRequest, auth, context)).rejects.toBeInstanceOf(
        ConflictException,
      );
      db.searchIndexMetadata.findFirst.mockResolvedValueOnce({
        ...inactiveRow,
        rebuildState: 'building',
      });
      await expect(service.dropIndex(dropRequest, auth, context)).rejects.toBeInstanceOf(
        ConflictException,
      );
      db.searchIndexMetadata.findFirst.mockResolvedValueOnce({
        ...inactiveRow,
        droppedAt: new Date(),
      });
      await expect(service.dropIndex(dropRequest, auth, context)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(adapter.deleteIndex).not.toHaveBeenCalled();
      expect(db.searchIndexMetadata.update).not.toHaveBeenCalled();
    });

    it('rejects when the version state races inside the audit transaction', async () => {
      const { service, db, adapter } = fixture();
      db.searchIndexMetadata.findFirst.mockResolvedValue(inactiveRow);
      db.searchIndexMetadata.findUnique.mockResolvedValueOnce({ ...inactiveRow, active: true });
      await expect(service.dropIndex(dropRequest, auth, context)).rejects.toBeInstanceOf(
        ConflictException,
      );
      // Physical deletion already happened; the retry-safe ordering means
      // the registry row stays undropped and no audit entry is written.
      expect(adapter.deleteIndex).toHaveBeenCalledWith('products-v2');
      expect(db.searchIndexMetadata.update).not.toHaveBeenCalled();
      expect(db.searchAuditLog.create).not.toHaveBeenCalled();
    });

    it('drops the physical index, marks the registry row dropped, and audits both states', async () => {
      const { service, db, adapter } = fixture();
      db.searchIndexMetadata.findFirst.mockResolvedValue(inactiveRow);
      db.searchIndexMetadata.findUnique.mockResolvedValueOnce(inactiveRow);
      const result = await service.dropIndex(dropRequest, auth, context);
      expect(result).toMatchObject({
        indexName: 'products-v2',
        version: 2,
        dropped: true,
        correlationId: 'search-governance-test',
      });
      expect(adapter.deleteIndex).toHaveBeenCalledWith('products-v2');
      // The registry row is never deleted: the append-only posture means
      // the one-way droppedAt transition is the truthful permanent record.
      expect(db.searchIndexMetadata.delete).not.toHaveBeenCalled();
      expect(db.searchIndexMetadata.update).toHaveBeenCalledWith({
        where: { id: inactiveRow.id },
        data: { droppedAt: expect.any(Date) },
      });
      expect(db.searchAuditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          id: result.auditReference,
          changeType: 'index_version_dropped',
          entityId: inactiveRow.id,
        }),
      });
    });
  });
});

describe('SearchAdminService PostgreSQL provider posture', () => {
  it('rejects reindex and drop with an explanatory conflict before parsing or scanning', async () => {
    const { service, db } = postgresProviderFixture();
    await expect(service.reindex(request, auth, context)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.reindex(request, auth, context)).rejects.toThrow(/PostgreSQL/);
    await expect(
      service.dropIndex(
        {
          reason: 'drop request',
          entityType: 'product',
          expectedVersion: 3,
          confirmation: 'DROP products v3',
        },
        auth,
        context,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.searchIndexMetadata.findMany).not.toHaveBeenCalled();
  });

  it('reports the postgres provider in index status', async () => {
    const { service } = postgresProviderFixture();
    const status = await service.indexStatus(auth);
    expect(status.provider).toBe('postgres');
    expect(status.warnings).toEqual([]);
  });

  it('emits a postgres-specific warning when the connectivity probe fails', async () => {
    const { service } = postgresProviderFixture({ pingFails: true });
    const status = await service.indexStatus(auth);
    expect(status.warnings).toEqual(['postgres_unavailable']);
  });
});
