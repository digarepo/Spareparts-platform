import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import {
  SearchVisibilityContextSchema,
  type SearchVisibilityContext,
} from '@spareparts/contracts/search';
import type { AuthContext } from '../../prisma/auth-context.extension';

export const SEARCH_VISIBILITY_CONTEXT = Symbol('search-visibility-context');

type SearchRequest = Request & {
  auth?: AuthContext;
  [SEARCH_VISIBILITY_CONTEXT]?: SearchVisibilityContext;
};

@Injectable()
export class SearchVisibilityContextGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<SearchRequest>();
    const auth = request.auth;
    const candidate = auth
      ? {
          scope: auth.scope,
          actorId: auth.accountId,
          tenantId: auth.scope === 'tenant' ? auth.tenantId : undefined,
        }
      : { scope: 'customer', actorId: 'anonymous' };

    const parsed = SearchVisibilityContextSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new ForbiddenException('Search visibility context is missing or invalid');
    }
    request[SEARCH_VISIBILITY_CONTEXT] = parsed.data;
    return true;
  }
}
