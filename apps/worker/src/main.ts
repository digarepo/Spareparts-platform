import { formatStructuredLog } from '@spareparts/observability';
import { isFeatureEnabled } from './runtime/feature-gates';
import { validateWorkerRuntimeConfig } from './runtime/runtime-config';
import { TenantJobRegistry } from './jobs/job-registry';
import { TenantJobRunner } from './jobs/job-runner';
import { tenantContextSmokeJob } from './jobs/smoke.job';
import { createSearchProductProjectionJob } from './jobs/search/search-projection.job';
import {
  createElasticsearchClient,
  ElasticsearchSearchAdapter,
  validateSearchInfrastructureConfig,
} from '@spareparts/search-infrastructure';

/** Worker entrypoint. The skeleton is explicit and does not start hidden consumers. */
export async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  validateWorkerRuntimeConfig(env);
  if (!isFeatureEnabled('WORKER_RUNTIME', env)) {
    console.log(
      formatStructuredLog('info', 'worker startup disabled', undefined, {
        type: 'worker_startup',
        outcome: 'disabled',
        gate: 'WORKER_RUNTIME',
      }),
    );
    return;
  }

  const registry = new TenantJobRegistry();
  registry.register(tenantContextSmokeJob);
  const searchConfig = validateSearchInfrastructureConfig(env);
  const searchAdapter = new ElasticsearchSearchAdapter(
    createElasticsearchClient(searchConfig),
    searchConfig,
  );
  registry.register(
    createSearchProductProjectionJob({
      indexDocuments: (indexName, documents) =>
        searchAdapter.indexProductDocuments(indexName, documents),
    }),
  );
  console.log(
    formatStructuredLog('info', 'worker startup ready', undefined, {
      type: 'worker_startup',
      outcome: 'ready',
      jobs: registry.names(),
    }),
  );

  if (env.WORKER_RUN_TENANT_CONTEXT_SMOKE === 'true') {
    const tenantId = env.WORKER_SMOKE_TENANT_ID;
    if (!tenantId) throw new Error('WORKER_SMOKE_TENANT_ID is required for the smoke job');
    await new TenantJobRunner().execute(
      tenantContextSmokeJob,
      {},
      {
        tenantId,
        actorId: env.WORKER_SMOKE_ACTOR_ID ?? 'worker-system',
        scope: 'tenant',
        correlationId: env.WORKER_SMOKE_CORRELATION_ID,
      },
    );
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(
      formatStructuredLog('error', 'worker startup failed', undefined, {
        type: 'worker_startup',
        outcome: 'failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  });
}
