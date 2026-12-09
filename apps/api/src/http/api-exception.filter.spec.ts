import { HttpException, HttpStatus } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { ApiExceptionFilter } from './api-exception.filter';

describe('ApiExceptionFilter', () => {
  const filter = new ApiExceptionFilter();

  function run(exception: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    return new Promise((resolve) => {
      const res = {
        setHeader: () => res,
        status(code: number) {
          this.code = code;
          return res;
        },
        code: 0,
        json(payload: Record<string, unknown>) {
          resolve({ status: this.code, body: payload });
        },
      };
      const host = {
        switchToHttp: () => ({
          getRequest: () => ({ headers: {}, header: () => undefined }),
          getResponse: () => res,
        }),
      } as unknown as ArgumentsHost;
      filter.catch(exception, host);
    });
  }

  it('masks internal details on unhandled faults', async () => {
    const { status, body } = await run(new Error('prisma constraint fk_order_tenant violated'));
    expect(status).toBe(500);
    const error = (body as { error: { code: string; message: string } }).error;
    expect(error.code).toBe('INTERNAL');
    expect(error.message).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('prisma');
  });

  it('preserves authored messages on thrown 5xx HttpExceptions', async () => {
    const { status, body } = await run(
      new HttpException('Search is temporarily unavailable', HttpStatus.SERVICE_UNAVAILABLE),
    );
    expect(status).toBe(503);
    const error = (body as { error: { message: string } }).error;
    expect(error.message).toBe('Search is temporarily unavailable');
  });

  it('preserves client-facing messages on 4xx errors', async () => {
    const { status, body } = await run(
      new HttpException('Order is not in a cancellable state', HttpStatus.CONFLICT),
    );
    expect(status).toBe(409);
    const error = (body as { error: { code: string; message: string } }).error;
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toBe('Order is not in a cancellable state');
  });
});
