import { JobRetryableError, type TenantJob } from '../job-runner';
import {
  buildProductSearchDocument,
  planSearchProjection,
  type ProductProjectionFact,
  type SearchIndexingDocument,
  type SearchProjectionTrigger,
} from '../../../../../domains/search/src';

export interface SearchProductProjectionJobInput {
  trigger: SearchProjectionTrigger;
  indexName: string;
  products: ProductProjectionFact[];
  productIds?: string[];
}

export interface SearchProductProjectionJobResult {
  indexedDocuments: number;
  idempotencyKey: string;
}

export interface SearchProductProjectionJobDependencies {
  indexDocuments: (indexName: string, documents: SearchIndexingDocument[]) => Promise<void>;
}

export function createSearchProductProjectionJob(
  dependencies: SearchProductProjectionJobDependencies,
): TenantJob<SearchProductProjectionJobInput, SearchProductProjectionJobResult> {
  return {
    name: 'search-product-projection',
    retryPolicy: { maxAttempts: 3, delayMs: 1000 },
    async handle(input, context) {
      if (!input || typeof input !== 'object') throw new Error('Projection input is required');
      if (!input.indexName || typeof input.indexName !== 'string') {
        throw new Error('Projection target index is required');
      }
      if (!Array.isArray(input.products)) throw new Error('Projection products must be an array');
      const plan = planSearchProjection({
        trigger: input.trigger,
        tenantId: context.tenantId,
        productIds: input.productIds,
      });
      for (const product of input.products) {
        if (product.tenantId !== context.tenantId) {
          throw new Error('Search projection input crosses tenant context');
        }
      }
      const documents = input.products.map((product) => buildProductSearchDocument(product));
      try {
        await dependencies.indexDocuments(input.indexName, documents);
      } catch (error) {
        throw new JobRetryableError(
          `Search projection indexing failed: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
      return { indexedDocuments: documents.length, idempotencyKey: plan.idempotencyKey };
    },
  };
}
