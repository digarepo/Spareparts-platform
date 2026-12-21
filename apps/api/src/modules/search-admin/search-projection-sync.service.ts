import { Inject, Injectable, Logger } from '@nestjs/common';
import { buildProductSearchDocument, type ProductProjectionFact } from '@spareparts/domains/search';
import type { ProductSearchAdapter } from '@spareparts/search-infrastructure';
import { SEARCH_ADAPTER, SEARCH_PROVIDER } from '../search/search.tokens';
import type { validateSearchInfrastructureConfig } from '@spareparts/search-infrastructure';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AuthContextManager,
  type InternalSystemContext,
} from '../../prisma/auth-context.extension';
import { SEARCH_INFRASTRUCTURE_CONFIG } from '../search/search.tokens';

type SearchInfraConfig = ReturnType<typeof validateSearchInfrastructureConfig>;

const SYNC_BATCH_SIZE = 100;
const SYNC_MAX_ATTEMPTS = 5;

export interface SearchProjectionSyncResult {
  claimed: number;
  indexed: number;
  deleted: number;
  skipped: 'no_active_index' | 'postgres_provider' | null;
}

interface QueueRow {
  id: string;
  productId: string;
  tenantId: string;
  trigger: string;
  attempts: number;
  lastError: string | null;
  enqueuedAt: Date;
}

const SYSTEM_CONTEXT: InternalSystemContext = {
  accountId: 'search-projection-sync',
  identityId: 'search-projection-sync',
  scope: 'system',
  isInternalSystem: true,
  systemType: 'cron',
  reason: 'incremental catalog search projection from the transactional outbox',
};

/**
 * Drains the search-projection outbox into the active search index.
 *
 * @remarks
 * - Rows are written by catalog/fitment mutations inside their own
 *   transactions, so a committed write can never be missed. The sweep is
 *   the only writer between governed reindexes; its upserts are keyed by
 *   productId and therefore idempotent.
 * - `product_deleted` rows purge the document. Upsert rows whose product
 *   no longer resolves a projection fact (hard-deleted through an
 *   unenqueued path) also purge, so the index can never retain a document
 *   for a product that does not exist.
 * - Rows that fail are re-marked with `attempts`/`lastError` and stop being
 *   claimed after {@link SYNC_MAX_ATTEMPTS}; they remain inspectable under
 *   the platform actor and are superseded by the next governed reindex.
 * - When no index is active the sweep is a no-op: the first governed
 *   reindex builds the projection wholesale and clears the queue.
 */
@Injectable()
export class SearchProjectionSyncService {
  private readonly logger = new Logger(SearchProjectionSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SEARCH_ADAPTER) private readonly adapter: ProductSearchAdapter,
    @Inject(SEARCH_INFRASTRUCTURE_CONFIG) private readonly config: SearchInfraConfig,
    @Inject(SEARCH_PROVIDER)
    private readonly searchProvider: 'postgres' | 'elasticsearch' = 'postgres',
  ) {}

  /** Runs one bounded drain. Returns a summary for tests and observability. */
  async runPass(): Promise<SearchProjectionSyncResult> {
    // Defense in depth under the PostgreSQL provider: rows are never drained
    // because indexing is a no-op and draining would falsely mark them
    // complete. They are preserved for a separately reviewed reconciliation
    // procedure; activation relies on the governed full reindex.
    if (this.searchProvider === 'postgres') {
      return { claimed: 0, indexed: 0, deleted: 0, skipped: 'postgres_provider' };
    }
    return await AuthContextManager.withContext(SYSTEM_CONTEXT, async () => {
      const active = await this.prisma.db.searchIndexMetadata.findFirst({
        where: { indexName: this.config.productAlias, entityType: 'product', active: true },
        select: { version: true },
      });
      if (!active) {
        return { claimed: 0, indexed: 0, deleted: 0, skipped: 'no_active_index' };
      }
      const indexName = `${this.config.productAlias}-v${active.version}`;

      const claimed = (await AuthContextManager.withRlsTransaction(this.prisma.db, (tx) =>
        (tx as any).searchProjectionQueue.findMany({
          where: { attempts: { lt: SYNC_MAX_ATTEMPTS } },
          orderBy: { enqueuedAt: 'asc' },
          take: SYNC_BATCH_SIZE,
        }),
      )) as QueueRow[];
      if (claimed.length === 0) {
        return { claimed: 0, indexed: 0, deleted: 0, skipped: null };
      }

      try {
        const deletedIds = claimed
          .filter((row) => row.trigger === 'product_deleted')
          .map((row) => row.productId);
        const upsertIds = claimed
          .filter((row) => row.trigger !== 'product_deleted')
          .map((row) => row.productId);

        const facts = await this.loadFacts(upsertIds);
        const factIds = new Set(facts.map((fact) => fact.id));
        for (const productId of upsertIds) {
          if (!factIds.has(productId)) deletedIds.push(productId);
        }
        const documents = facts.map((fact) => buildProductSearchDocument(fact));
        await this.adapter.indexProductDocuments(indexName, documents);
        await this.adapter.deleteProductDocuments(indexName, deletedIds);

        await AuthContextManager.withRlsTransaction(this.prisma.db, (tx) =>
          (tx as any).searchProjectionQueue.deleteMany({
            where: { id: { in: claimed.map((row) => row.id) } },
          }),
        );
        return {
          claimed: claimed.length,
          indexed: documents.length,
          deleted: deletedIds.length,
          skipped: null,
        };
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
        this.logger.warn(
          `Search projection sync pass failed for ${claimed.length} queued product(s): ${message}`,
        );
        try {
          await AuthContextManager.withRlsTransaction(this.prisma.db, (tx) =>
            (tx as any).searchProjectionQueue.updateMany({
              where: { id: { in: claimed.map((row) => row.id) } },
              data: { attempts: { increment: 1 }, lastError: message },
            }),
          );
        } catch (markError) {
          this.logger.error('Failed to record search projection sync failure', {
            error: markError instanceof Error ? markError.message : String(markError),
          });
        }
        throw error;
      }
    });
  }

  /**
   * Loads product projection facts. With no ids the scan is unbounded and
   * used by the governed full reindex; with ids it serves incremental sync.
   *
   * @remarks Domain AO fitment edges project into discovery with the
   * vehicle span embedded so year coverage is computable at indexing time.
   * Only explicit declarations are read; nothing is inferred from
   * taxonomy, text, or behavior.
   */
  async loadFacts(productIds?: string[]): Promise<ProductProjectionFact[]> {
    const products = await this.prisma.db.product.findMany({
      where: productIds ? { id: { in: productIds } } : undefined,
      include: {
        variants: { where: { deletedAt: null } },
        taxonomy: { include: { taxonomy: true } },
        fitmentEdges: { include: { vehicle: true } },
      },
      orderBy: { id: 'asc' },
    });
    return products.map((product) => ({
      id: product.id,
      tenantId: product.tenantId,
      slug: product.slug,
      name: product.name,
      status: product.status as 'draft' | 'published' | 'inactive',
      description: product.description,
      publishedAt: product.publishedAt,
      updatedAt: product.updatedAt,
      taxonomy: product.taxonomy.map((entry) => ({
        taxonomyId: entry.taxonomyId,
        taxonomy: entry.taxonomy ? { id: entry.taxonomy.id, label: entry.taxonomy.label } : null,
      })),
      variants: product.variants.map((variant) => ({
        sku: variant.sku,
        name: variant.name,
        description: variant.description,
        attributes: variant.attributes,
      })),
      fitment: product.fitmentEdges.map((edge) => ({
        vehicleId: edge.vehicleId,
        kind: edge.kind as 'fit' | 'exclusion',
        yearStart: edge.yearStart,
        yearEnd: edge.yearEnd,
        vehicle: { yearStart: edge.vehicle.yearStart, yearEnd: edge.vehicle.yearEnd },
      })),
    }));
  }
}
