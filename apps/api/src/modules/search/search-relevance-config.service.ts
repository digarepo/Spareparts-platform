import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AuthContextManager,
  type InternalSystemContext,
} from '../../prisma/auth-context.extension';
import type { SearchVisibilityContext } from '@spareparts/contracts/search';

interface CachedRelevance {
  expiresAt: number;
  rows: Array<{
    scopeType: string;
    tenantId: string | null;
    configType: string;
    key: string;
    value: unknown;
    version: number;
  }>;
}

@Injectable()
export class SearchRelevanceConfigService {
  private cache: CachedRelevance | undefined;

  constructor(private readonly prisma: PrismaService) {}

  invalidate(): void {
    this.cache = undefined;
  }

  async effectiveConfigFor(context: SearchVisibilityContext): Promise<{
    synonyms: Array<{ key: string; terms: string[] }>;
    fieldWeights: Record<string, number | undefined>;
  }> {
    const rows = await this.loadRows();
    const effective = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (row.scopeType !== 'global') continue;
      effective.set(`${row.configType}:${row.key}`, row);
    }
    if (context.scope === 'tenant' && context.tenantId) {
      for (const row of rows) {
        if (row.scopeType === 'tenant' && row.tenantId === context.tenantId) {
          effective.set(`${row.configType}:${row.key}`, row);
        }
      }
    }

    const synonyms: Array<{ key: string; terms: string[] }> = [];
    let fieldWeights: Record<string, number | undefined> = {};
    for (const row of effective.values()) {
      const value = row.value as Record<string, unknown>;
      if (row.configType === 'synonym' && Array.isArray(value?.terms)) {
        synonyms.push({
          key: row.key,
          terms: value.terms.filter((term): term is string => typeof term === 'string'),
        });
      }
      if (row.configType === 'weight' && value?.weights && typeof value.weights === 'object') {
        fieldWeights = { ...fieldWeights, ...(value.weights as Record<string, number>) };
      }
    }
    return { synonyms, fieldWeights };
  }

  private async loadRows(): Promise<CachedRelevance['rows']> {
    if (this.cache && this.cache.expiresAt > Date.now()) return this.cache.rows;
    const context: InternalSystemContext = {
      accountId: 'search-relevance-loader',
      identityId: 'search-relevance-loader',
      scope: 'system',
      isInternalSystem: true,
      systemType: 'admin',
      reason: 'load governed search relevance configuration',
    };
    const rows = await AuthContextManager.withContext(context, async () => {
      return await this.prisma.db.searchRelevanceConfig.findMany({
        where: { status: 'active' },
        select: {
          scopeType: true,
          tenantId: true,
          configType: true,
          key: true,
          value: true,
          version: true,
        },
        orderBy: [{ key: 'asc' }, { version: 'asc' }],
      });
    });
    this.cache = { rows, expiresAt: Date.now() + 30_000 };
    return rows;
  }
}
