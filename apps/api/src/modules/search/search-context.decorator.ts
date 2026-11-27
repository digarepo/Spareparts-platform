import { createParamDecorator, ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { SearchVisibilityContext } from '@spareparts/contracts/search';
import { SEARCH_VISIBILITY_CONTEXT } from '../../http/guards/search.guard';

export const CurrentSearchVisibility = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): SearchVisibilityContext => {
    const request = ctx.switchToHttp().getRequest<Record<symbol, SearchVisibilityContext>>();
    const context = request[SEARCH_VISIBILITY_CONTEXT];
    if (!context) throw new ForbiddenException('Search visibility context is unavailable');
    return context;
  },
);
