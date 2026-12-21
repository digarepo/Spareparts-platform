import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { AuthService } from '../../auth/auth.service';
import type {
  SearchConfigMutationResponse,
  SearchIndexDropResponse,
  SearchIndexStatus,
  SearchReindexResponse,
} from '@spareparts/contracts/search';
import {
  SearchIndexDropRequestSchema,
  SearchReindexRequestSchema,
  SearchSynonymMutationSchema,
  SearchWeightMutationSchema,
  SearchConfigurationQuerySchema,
  SearchConfigurationListSchema,
} from '@spareparts/contracts/search';
import { generateULID, type RequestContext } from '@spareparts/contracts';
import { buildProductSearchDocument, type ProductProjectionFact } from '@spareparts/domains/search';
import type { ProductSearchAdapter } from '@spareparts/search-infrastructure';
import { SEARCH_ADAPTER } from '../search/search.tokens';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AuthContextManager,
  type AuthContext,
  type InternalSystemContext,
} from '../../prisma/auth-context.extension';
import { SEARCH_INFRASTRUCTURE_CONFIG, SEARCH_PROVIDER } from '../search/search.tokens';
import { Inject } from '@nestjs/common';
import type { validateSearchInfrastructureConfig } from '@spareparts/search-infrastructure';
import { SearchRelevanceConfigService } from '../search/search-relevance-config.service';
import { SearchProjectionSyncService } from './search-projection-sync.service';

type SearchInfraConfig = ReturnType<typeof validateSearchInfrastructureConfig>;

@Injectable()
export class SearchAdminService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(SEARCH_ADAPTER) private readonly adapter: ProductSearchAdapter,
    @Inject(SEARCH_INFRASTRUCTURE_CONFIG) private readonly config: SearchInfraConfig,
    private readonly relevanceConfig: SearchRelevanceConfigService,
    private readonly authService: AuthService,
    private readonly projectionSync: SearchProjectionSyncService,
    @Inject(SEARCH_PROVIDER)
    private readonly searchProvider: 'postgres' | 'elasticsearch' = 'postgres',
  ) {}

  /**
   * Elasticsearch index lifecycle operations are meaningless under the
   * PostgreSQL provider because the database is the index. They are rejected
   * server-side rather than silently succeeding so operators never believe a
   * physical rebuild or drop happened. Activation of Elasticsearch followed
   * by a governed full reindex is the only supported transition path.
   */
  private requireLifecycleProvider(operation: 'reindex' | 'drop'): void {
    if (this.searchProvider === 'postgres') {
      throw new ConflictException(
        `Search index ${operation} is not supported under the PostgreSQL search provider: ` +
          'the system of record is read directly and there is no physical index lifecycle. ' +
          'Activate the Elasticsearch provider and run a governed full reindex to transition.',
      );
    }
  }

  private async requirePermission(auth: AuthContext, action: 'view' | 'act') {
    if (auth.scope !== 'platform') throw new ForbiddenException('Platform context is required');
    const authorization = await this.authService.getAuthorizationContext(auth.accountId);
    if (!authorization.permissions.includes(`${action}:search-governance`))
      throw new ForbiddenException('Search governance access is not permitted');
  }

  async listConfiguration(input: unknown, auth: AuthContext) {
    await this.requirePermission(auth, 'view');
    const parsed = SearchConfigurationQuerySchema.parse(input);
    const rows = await this.prisma.db.searchRelevanceConfig.findMany({
      where: { scopeType: parsed.scope, tenantId: parsed.tenantId ?? null, status: 'active' },
      orderBy: [{ configType: 'asc' }, { key: 'asc' }],
      take: 101,
    });
    return SearchConfigurationListSchema.parse({
      configurations: rows.slice(0, 100).map((row) => ({
        id: row.id,
        scope: row.scopeType,
        tenantId: row.tenantId,
        configType: row.configType,
        key: row.key,
        version: row.version,
        createdAt: row.createdAt.toISOString(),
        ...(row.configType === 'synonym'
          ? { terms: (row.value as Record<string, unknown>).terms }
          : { weights: (row.value as Record<string, unknown>).weights }),
      })),
      hasMore: rows.length > 100,
    });
  }

  async upsertSynonyms(
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<SearchConfigMutationResponse> {
    await this.requirePermission(auth, 'act');
    const parsed = SearchSynonymMutationSchema.parse(input);
    return await this.writeRelevanceConfig({
      scopeType: parsed.scope,
      tenantId: parsed.tenantId,
      configType: 'synonym',
      key: parsed.key,
      value: { terms: parsed.terms },
      reason: parsed.reason,
      changeType: 'synonym_updated',
      actorId: auth.accountId,
      correlationId: requestContext.correlationId,
    });
  }

  async upsertWeights(
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<SearchConfigMutationResponse> {
    await this.requirePermission(auth, 'act');
    const parsed = SearchWeightMutationSchema.parse(input);
    return await this.writeRelevanceConfig({
      scopeType: parsed.scope,
      tenantId: parsed.tenantId,
      configType: 'weight',
      key: parsed.key,
      value: { weights: parsed.weights },
      reason: parsed.reason,
      changeType: 'weights_updated',
      actorId: auth.accountId,
      correlationId: requestContext.correlationId,
    });
  }

  async indexStatus(auth: AuthContext): Promise<SearchIndexStatus> {
    await this.requirePermission(auth, 'view');
    const latest = await this.prisma.db.searchIndexMetadata.findFirst({
      where: { indexName: this.config.productAlias, entityType: 'product' },
      orderBy: { version: 'desc' },
    });
    const building = await this.prisma.db.searchIndexMetadata.count({
      where: { indexName: this.config.productAlias, rebuildState: 'building' },
    });
    const nextVersion = (latest?.version ?? 0) + 1;
    const rows = await this.prisma.db.searchIndexMetadata.findMany({
      orderBy: [{ indexName: 'asc' }, { version: 'desc' }],
      take: 50,
    });
    const warnings: string[] = [];
    try {
      await this.adapter.ping();
    } catch {
      warnings.push(
        this.searchProvider === 'postgres' ? 'postgres_unavailable' : 'elasticsearch_unavailable',
      );
    }
    return {
      provider: this.searchProvider,
      indexes: rows.map((row) => ({
        id: row.id,
        indexName: row.indexName,
        entityType: row.entityType,
        version: row.version,
        mappingHash: row.mappingHash,
        active: row.active,
        rebuildState: row.rebuildState as 'building' | 'ready' | 'failed',
        lastRebuildAt: row.lastRebuildAt?.toISOString() ?? null,
        droppedAt: row.droppedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      warnings,
      reindexTarget: {
        indexName: this.config.productAlias,
        version: nextVersion,
        physicalIndexName: `${this.config.productAlias}-v${nextVersion}`,
        building: building > 0,
      },
    };
  }

  async reindex(
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<SearchReindexResponse> {
    await this.requirePermission(auth, 'act');
    this.requireLifecycleProvider('reindex');
    const parsed = SearchReindexRequestSchema.parse(input);
    if (parsed.entityType !== 'product') throw new Error('Unsupported search entity type');

    const reindexStartedAt = new Date();
    const started = await this.startReindexMetadata(auth, requestContext, parsed);
    const physicalIndexName = `${this.config.productAlias}-v${started.version}`;
    try {
      const products = await this.scanProductProjectionFacts();
      const documents = products.map((product) => buildProductSearchDocument(product));
      await this.adapter.createProductIndex(physicalIndexName);
      await this.adapter.indexProductDocuments(physicalIndexName, documents);
      const indexedDocuments = await this.adapter.countIndexDocuments(physicalIndexName);
      if (indexedDocuments !== products.length) {
        throw new Error(
          `Search reindex verification failed: indexed ${indexedDocuments} of ${products.length}`,
        );
      }
      await this.adapter.swapProductIndexAlias(this.config.productAlias, physicalIndexName);
      const auditReference = await this.completeReindexMetadata(
        started.id,
        auth,
        requestContext,
        parsed.reason,
        reindexStartedAt,
      );
      this.relevanceConfig.invalidate();
      return {
        indexName: physicalIndexName,
        version: started.version,
        indexedDocuments,
        sourceDocuments: products.length,
        state: 'ready',
        auditReference,
        correlationId: requestContext.correlationId,
      };
    } catch (error) {
      await this.failReindexMetadata(started.id, auth, requestContext, parsed.reason, error);
      throw error;
    }
  }

  /**
   * Governed physical-index drop. Every reindex orphans the previous
   * version, so without cleanup old projections accumulate forever. A drop
   * is irreversible but never destructive to truth: indices are pure
   * projections rebuildable from authoritative catalog data. The active
   * version, in-progress builds, and already-dropped versions are
   * structurally undroppable. The registry row is never deleted — the
   * append-only schema posture is deliberate, and the one-way droppedAt
   * transition is more truthful than deletion because what remains is
   * exactly what happened. The row is re-verified inside the audit
   * transaction so a concurrent activation cannot race the drop, and
   * physical deletion happens first while tolerating a missing index, so
   * a failed audit transaction leaves the operation safely retryable.
   */
  async dropIndex(
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<SearchIndexDropResponse> {
    await this.requirePermission(auth, 'act');
    this.requireLifecycleProvider('drop');
    const parsed = SearchIndexDropRequestSchema.parse(input);
    if (parsed.entityType !== 'product') throw new Error('Unsupported search entity type');

    const target = await this.prisma.db.searchIndexMetadata.findFirst({
      where: {
        indexName: this.config.productAlias,
        entityType: 'product',
        version: parsed.expectedVersion,
      },
    });
    if (!target) {
      throw new ConflictException(
        'Search index version is not registered. Refresh index health and confirm the target.',
      );
    }
    if (target.active) {
      throw new ConflictException('The active search index version can never be dropped');
    }
    if (target.rebuildState === 'building') {
      throw new ConflictException('A search index build in progress can never be dropped');
    }
    if (target.droppedAt) {
      throw new ConflictException('The search index version is already dropped');
    }

    const physicalIndexName = `${this.config.productAlias}-v${parsed.expectedVersion}`;
    await this.adapter.deleteIndex(physicalIndexName);

    const auditReference = generateULID();
    await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`search-reindex:${this.config.productAlias}`}))`;
      const current = await tx.searchIndexMetadata.findUnique({ where: { id: target.id } });
      if (!current) {
        throw new ConflictException('Search index version is no longer registered');
      }
      if (current.active || current.rebuildState === 'building' || current.droppedAt) {
        throw new ConflictException(
          'Search index version changed state. Refresh index health and confirm the target.',
        );
      }
      const droppedAt = new Date();
      const after = await tx.searchIndexMetadata.update({
        where: { id: current.id },
        data: { droppedAt },
      });
      await tx.searchAuditLog.create({
        data: {
          id: auditReference,
          actorId: auth.accountId,
          actorScope: 'platform',
          changeType: 'index_version_dropped',
          entityType: 'search_index_metadata',
          entityId: current.id,
          beforeState: toJsonValue(current),
          afterState: toJsonValue(after),
          reason: parsed.reason,
          correlationId: requestContext.correlationId,
        },
      });
    });

    return {
      indexName: physicalIndexName,
      version: parsed.expectedVersion,
      dropped: true,
      auditReference,
      correlationId: requestContext.correlationId,
    };
  }

  private async writeRelevanceConfig(input: {
    scopeType: 'global' | 'tenant';
    tenantId?: string;
    configType: 'synonym' | 'weight';
    key: string;
    value: Record<string, unknown>;
    reason: string;
    changeType: 'synonym_updated' | 'weights_updated';
    actorId: string;
    correlationId: string;
  }): Promise<SearchConfigMutationResponse> {
    const id = generateULID();
    const auditReference = generateULID();
    const result = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as any;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`search-config:${input.scopeType}:${input.tenantId ?? ''}:${input.configType}:${input.key}`}))`;
        const prior = await tx.searchRelevanceConfig.findMany({
          where: {
            scopeType: input.scopeType,
            tenantId: input.tenantId ?? null,
            configType: input.configType,
            key: input.key,
            status: 'active',
          },
          orderBy: { version: 'desc' },
        });
        const nextVersion = ((prior[0]?.version as number | undefined) ?? 0) + 1;
        await tx.searchRelevanceConfig.updateMany({
          where: {
            scopeType: input.scopeType,
            tenantId: input.tenantId ?? null,
            configType: input.configType,
            key: input.key,
            status: 'active',
          },
          data: { status: 'superseded' },
        });
        const created = await tx.searchRelevanceConfig.create({
          data: {
            id,
            scopeType: input.scopeType,
            tenantId: input.tenantId ?? null,
            configType: input.configType,
            key: input.key,
            value: input.value,
            version: nextVersion,
            status: 'active',
            reason: input.reason,
            createdBy: input.actorId,
          },
        });
        await tx.searchAuditLog.create({
          data: {
            id: auditReference,
            actorId: input.actorId,
            actorScope: 'platform',
            changeType: input.changeType,
            entityType: 'search_relevance_config',
            entityId: created.id,
            beforeState: { active: prior },
            afterState: { active: created },
            reason: input.reason,
            correlationId: input.correlationId,
          },
        });
        return created;
      },
    );
    this.relevanceConfig.invalidate();
    return {
      id: result.id,
      scope: result.scopeType as 'global' | 'tenant',
      tenantId: result.tenantId ?? undefined,
      configType: result.configType as 'synonym' | 'weight',
      key: result.key,
      version: result.version,
      status: 'active',
      auditReference,
      correlationId: input.correlationId,
    };
  }

  private async startReindexMetadata(
    auth: AuthContext,
    requestContext: RequestContext,
    input: { reason: string; expectedIndexName: string; expectedVersion: number },
  ) {
    const reason = input.reason;
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`search-reindex:${this.config.productAlias}`}))`;
      const building = await tx.searchIndexMetadata.count({
        where: { indexName: this.config.productAlias, rebuildState: 'building' },
      });
      if (building > 0) throw new ConflictException('A search reindex is already in progress');
      const latest = await tx.searchIndexMetadata.findFirst({
        where: { indexName: this.config.productAlias, entityType: 'product' },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const version = (latest?.version ?? 0) + 1;
      if (input.expectedIndexName !== this.config.productAlias || input.expectedVersion !== version)
        throw new ConflictException(
          'Reindex target changed. Refresh index health and confirm the new target.',
        );
      const metadata = await tx.searchIndexMetadata.create({
        data: {
          id: generateULID(),
          indexName: this.config.productAlias,
          entityType: 'product',
          version,
          mappingHash: this.adapter.productMappingHash(),
          active: false,
          rebuildState: 'building',
        },
      });
      await tx.searchAuditLog.create({
        data: {
          id: generateULID(),
          actorId: auth.accountId,
          actorScope: 'platform',
          changeType: 'index_rebuild_started',
          entityType: 'search_index_metadata',
          entityId: metadata.id,
          afterState: toJsonValue({
            indexName: metadata.indexName,
            version: metadata.version,
            mappingHash: metadata.mappingHash,
          }),
          reason,
          correlationId: requestContext.correlationId,
        },
      });
      return metadata;
    });
  }

  private async completeReindexMetadata(
    metadataId: string,
    auth: AuthContext,
    requestContext: RequestContext,
    reason: string,
    reindexStartedAt: Date,
  ): Promise<string> {
    const auditReference = generateULID();
    await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as any;
      const before = await tx.searchIndexMetadata.findUnique({ where: { id: metadataId } });
      // Outbox rows enqueued before the build started are superseded: the
      // fresh projection already reflects their mutations. Rows enqueued
      // during the build must survive so the next sync pass reprojects
      // them into the newly active index.
      await tx.searchProjectionQueue.deleteMany({
        where: { enqueuedAt: { lt: reindexStartedAt } },
      });
      await tx.searchIndexMetadata.updateMany({
        where: { indexName: this.config.productAlias, active: true, id: { not: metadataId } },
        data: { active: false },
      });
      const after = await tx.searchIndexMetadata.update({
        where: { id: metadataId },
        data: {
          active: true,
          rebuildState: 'ready',
          lastRebuildAt: new Date(),
        },
      });
      await tx.searchAuditLog.create({
        data: {
          id: auditReference,
          actorId: auth.accountId,
          actorScope: 'platform',
          changeType: 'index_rebuild_completed',
          entityType: 'search_index_metadata',
          entityId: metadataId,
          beforeState: toJsonValue(before),
          afterState: toJsonValue(after),
          reason,
          correlationId: requestContext.correlationId,
        },
      });
    });
    return auditReference;
  }

  private async failReindexMetadata(
    metadataId: string,
    auth: AuthContext,
    requestContext: RequestContext,
    reason: string,
    error: unknown,
  ): Promise<void> {
    try {
      await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as any;
        const before = await tx.searchIndexMetadata.findUnique({ where: { id: metadataId } });
        const after = await tx.searchIndexMetadata.update({
          where: { id: metadataId },
          data: { active: false, rebuildState: 'failed' },
        });
        await tx.searchAuditLog.create({
          data: {
            id: generateULID(),
            actorId: auth.accountId,
            actorScope: 'platform',
            changeType: 'index_rebuild_failed',
            entityType: 'search_index_metadata',
            entityId: metadataId,
            beforeState: toJsonValue(before),
            afterState: toJsonValue({
              ...after,
              errorName: error instanceof Error ? error.name : 'unknown',
            }),
            reason,
            correlationId: requestContext.correlationId,
          },
        });
      });
    } catch {
      return;
    }
  }

  private async scanProductProjectionFacts(): Promise<ProductProjectionFact[]> {
    const context: InternalSystemContext = {
      accountId: 'search-product-reindex',
      identityId: 'search-product-reindex',
      scope: 'system',
      isInternalSystem: true,
      systemType: 'admin',
      reason: 'project approved catalog discovery fields into search index',
    };
    return await AuthContextManager.withContext(context, () => this.projectionSync.loadFacts());
  }
}

function toJsonValue(value: unknown): unknown {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}
