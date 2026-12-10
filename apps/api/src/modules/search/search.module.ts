import { ObservabilityModule } from '../../infrastructure/observability.module';
import { Module } from '@nestjs/common';
import {
  createElasticsearchClient,
  ElasticsearchSearchAdapter,
  validateSearchInfrastructureConfig,
} from '@spareparts/search-infrastructure';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { SearchRelevanceConfigService } from './search-relevance-config.service';

export const SEARCH_INFRASTRUCTURE_CONFIG = Symbol('search-infrastructure-config');

@Module({
  imports: [ObservabilityModule, PrismaModule, AuthModule],
  controllers: [SearchController],
  providers: [
    {
      provide: SEARCH_INFRASTRUCTURE_CONFIG,
      useFactory: () => validateSearchInfrastructureConfig(process.env),
    },
    {
      provide: ElasticsearchSearchAdapter,
      useFactory: (config: ReturnType<typeof validateSearchInfrastructureConfig>) => {
        return new ElasticsearchSearchAdapter(createElasticsearchClient(config), config);
      },
      inject: [SEARCH_INFRASTRUCTURE_CONFIG],
    },
    SearchRelevanceConfigService,
    SearchService,
  ],
  exports: [ElasticsearchSearchAdapter, SearchRelevanceConfigService, SEARCH_INFRASTRUCTURE_CONFIG],
})
export class SearchModule {}
