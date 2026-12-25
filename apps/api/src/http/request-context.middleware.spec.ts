import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it } from 'vitest';

import type { RequestContext } from '@spareparts/contracts';

import { getRequestContext } from '../infrastructure/request-context';
import { RequestContextMiddleware } from './request-context.middleware';

function invoke(header?: string): { context: RequestContext | undefined; responseHeader: unknown } {
  const middleware = new RequestContextMiddleware();
  let context: RequestContext | undefined;
  const request = {
    header: (name: string) => (name === 'x-correlation-id' ? header : undefined),
  } as Request;
  const headers = new Map<string, string>();
  const response = {
    setHeader: (name: string, value: string) => headers.set(name, value),
  } as unknown as Response;
  const next: NextFunction = () => {
    context = getRequestContext();
  };

  middleware.use(request, response, next);
  return { context, responseHeader: headers.get('x-correlation-id') };
}

describe('RequestContextMiddleware correlation boundary', () => {
  it('preserves a contract-valid caller correlation reference', () => {
    const valid = 'corr-search-http-test';
    const result = invoke(valid);
    expect(result.context?.correlationId).toBe(valid);
    expect(result.responseHeader).toBe(valid);
  });

  it('replaces missing, short, or overlong references with a generated UUID', () => {
    for (const invalid of [undefined, 'short', 'x'.repeat(101)]) {
      const result = invoke(invalid);
      expect(result.context?.correlationId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      expect(result.responseHeader).toBe(result.context?.correlationId);
    }
  });
});
