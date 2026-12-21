import { ObservabilityModule } from '../../infrastructure/observability.module';
import { Module } from '@nestjs/common';
import {
  createElasticsearchClient,
  ElasticsearchSearchAdapter,
  PostgresSearchAdapter,
  resolveSearchProvider,
  validateSearchInfrastructureConfig,
  type PostgresSearchTransactionProvider,
  type ProductSearchAdapter,
} from '@spareparts/search-infrastructure';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import { AuthModule } from '../../auth/auth.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { SearchRelevanceConfigService } from './search-relevance-config.service';

import { SEARCH_ADAPTER, SEARCH_INFRASTRUCTURE_CONFIG, SEARCH_PROVIDER } from './search.tokens';

export { SEARCH_ADAPTER, SEARCH_INFRASTRUCTURE_CONFIG, SEARCH_PROVIDER };

@Module({
  imports: [ObservabilityModule, PrismaModule, AuthModule],
  controllers: [SearchController],
  providers: [
    {
      provide: SEARCH_INFRASTRUCTURE_CONFIG,
      useFactory: () => validateSearchInfrastructureConfig(process.env),
    },
    {
      provide: SEARCH_PROVIDER,
      useFactory: () => resolveSearchProvider(process.env),
    },
    {
      provide: SEARCH_ADAPTER,
      useFactory: (
        config: ReturnType<typeof validateSearchInfrastructureConfig>,
        provider: 'postgres' | 'elasticsearch',
        prisma: PrismaService,
      ): ProductSearchAdapter => {
        if (provider === 'postgres') {
          // PostgreSQL provider: reads the system of record inside the
          // caller's RLS transaction context. Elasticsearch is never
          // instantiated, so its absence cannot affect startup or health.
          const transactions: PostgresSearchTransactionProvider = {
            withTransaction: (operation) =>
              AuthContextManager.withRlsTransaction(prisma.db, async (tx) =>
                operation(tx as never),
              ),
          };
          // The connectivity probe is the bounded SELECT 1 executor backed by
          // the base client, so health checks never depend on request
          // authentication context and can never read application data.
          return new PostgresSearchAdapter(transactions, prisma.connectivityProbe);
        }
        return new ElasticsearchSearchAdapter(createElasticsearchClient(config), config);
      },
      inject: [SEARCH_INFRASTRUCTURE_CONFIG, SEARCH_PROVIDER, PrismaService],
    },
    SearchRelevanceConfigService,
    SearchService,
  ],
  exports: [
    SEARCH_ADAPTER,
    SEARCH_PROVIDER,
    SearchRelevanceConfigService,
    SEARCH_INFRASTRUCTURE_CONFIG,
  ],
})
export class SearchModule {}
