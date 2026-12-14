import { Client } from '@elastic/elasticsearch';
import type { SearchInfrastructureConfig } from './es.config';

export interface ElasticsearchClientLike {
  search(params: Record<string, unknown>): Promise<unknown>;
  bulk(params: Record<string, unknown>): Promise<unknown>;
  count(params: Record<string, unknown>): Promise<unknown>;
  ping(): Promise<unknown>;
  indices: {
    create(params: Record<string, unknown>): Promise<unknown>;
    exists(params: Record<string, unknown>): Promise<boolean>;
    existsAlias(params: Record<string, unknown>): Promise<boolean>;
    updateAliases(params: Record<string, unknown>): Promise<unknown>;
    delete(params: Record<string, unknown>): Promise<unknown>;
  };
}

export function createElasticsearchClient(
  config: SearchInfrastructureConfig,
): ElasticsearchClientLike {
  return new Client({
    node: config.node,
    requestTimeout: config.requestTimeoutMs,
    maxRetries: config.maxRetries,
  }) as unknown as ElasticsearchClientLike;
}
