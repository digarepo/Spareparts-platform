import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { SearchResultEnvelope, SearchVisibilityContext } from '@spareparts/contracts/search';
import { OptionalAuthGuard } from '../../auth/guards/optional-auth.guard';
import { SearchVisibilityContextGuard } from '../../http/guards/search.guard';
import { CurrentSearchVisibility } from './search-context.decorator';
import { SearchService } from './search.service';

@Controller('search')
@UseGuards(OptionalAuthGuard, SearchVisibilityContextGuard)
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  async search(
    @Query() raw: Record<string, unknown>,
    @CurrentSearchVisibility() visibility: SearchVisibilityContext,
  ): Promise<SearchResultEnvelope> {
    return await this.searchService.searchProducts(parseHttpSearchQuery(raw), visibility);
  }

  @Get('products')
  async searchProducts(
    @Query() raw: Record<string, unknown>,
    @CurrentSearchVisibility() visibility: SearchVisibilityContext,
  ): Promise<SearchResultEnvelope> {
    return await this.searchService.searchProducts(parseHttpSearchQuery(raw), visibility);
  }
}

function parseHttpSearchQuery(raw: Record<string, unknown>): Record<string, unknown> {
  const categoryIds = parseStringList(raw.categoryIds ?? raw.categoryId);
  return {
    query:
      typeof raw.query === 'string' ? raw.query : typeof raw.q === 'string' ? raw.q : undefined,
    categoryIds,
    attributes: parseAttributes(raw),
    fitVehicleId: typeof raw.fitVehicleId === 'string' ? raw.fitVehicleId : undefined,
    fitYear: raw.fitYear,
    page: raw.page,
    limit: raw.limit,
    sort: typeof raw.sort === 'string' ? raw.sort : undefined,
  };
}

function parseStringList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  if (typeof value === 'string' && value.length > 0) {
    return value.split(',').map((item) => item.trim());
  }
  return undefined;
}

function parseAttributes(raw: Record<string, unknown>): Record<string, string[]> | undefined {
  const output: Record<string, string[]> = {};
  if (raw.attributes !== undefined) {
    if (typeof raw.attributes !== 'string' || !raw.attributes.trim()) {
      throw new BadRequestException('attributes must be a JSON object string');
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw.attributes);
    } catch {
      throw new BadRequestException('attributes must be valid JSON');
    }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
      throw new BadRequestException('attributes must be a JSON object');
    }
    for (const [key, value] of Object.entries(decoded)) {
      if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
        output[key] = value as string[];
      } else if (typeof value === 'string') {
        output[key] = [value];
      } else {
        throw new BadRequestException('attribute filter values must be strings');
      }
    }
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!key.startsWith('attribute_')) continue;
    const attributeKey = key.slice('attribute_'.length);
    const values = parseStringList(value);
    if (attributeKey && values) output[attributeKey] = values;
  }
  return Object.keys(output).length ? output : undefined;
}
