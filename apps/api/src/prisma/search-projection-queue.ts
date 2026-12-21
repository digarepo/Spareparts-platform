import { generateULID } from '@spareparts/contracts';
import { resolveSearchProvider } from '@spareparts/search-infrastructure';
import type { SearchProjectionTrigger } from '@spareparts/domains/search';

export interface SearchProjectionQueueItem {
  productId: string;
  tenantId: string;
  trigger: SearchProjectionTrigger;
}

type QueueClient = {
  searchProjectionQueue: {
    upsert(args: {
      where: { productId: string };
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    }): Promise<unknown>;
  };
};

/**
 * Transactional outbox upsert for incremental search projection.
 *
 * @remarks Call inside the same transaction that mutates catalog/fitment
 * truth so a committed write can never be missed by the projection sweep.
 * One row per product — repeated changes collapse and refresh the enqueue
 * timestamp, trigger, and retry budget. The advisory-locked sync sweep
 * drains rows into the active search index; a governed reindex supersedes
 * and clears pending rows.
 */
export async function enqueueSearchProjection(
  tx: QueueClient,
  items: readonly SearchProjectionQueueItem[],
): Promise<void> {
  // PostgreSQL-provider deployments read the system of record directly, so
  // projection events have no consumer: the sync scheduler is disabled and
  // indexing methods are no-ops. Skipping the writes avoids dead queue
  // growth while preserving any rows already present. Provider selection is
  // process-static deployment configuration. When a deployment transitions
  // to Elasticsearch, activation REQUIRES a governed full reindex — queued
  // rows alone never reconstruct missed writes.
  if (resolveSearchProvider(process.env) === 'postgres') {
    return;
  }
  const deduped = new Map<string, SearchProjectionQueueItem>();
  for (const item of items) {
    if (item.productId && item.tenantId) deduped.set(item.productId, item);
  }
  for (const item of deduped.values()) {
    await tx.searchProjectionQueue.upsert({
      where: { productId: item.productId },
      create: {
        id: generateULID(),
        productId: item.productId,
        tenantId: item.tenantId,
        trigger: item.trigger,
      },
      update: {
        trigger: item.trigger,
        attempts: 0,
        lastError: null,
        enqueuedAt: new Date(),
      },
    });
  }
}
