import { afterEach, describe, expect, it, vi } from 'vitest';
import { runWithRequestContext } from './request-context';
import { StructuredNestLogger } from './structured-nest-logger';

describe('StructuredNestLogger', () => {
  afterEach(() => vi.restoreAllMocks());

  it('emits JSON logs with mandatory request fields', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    runWithRequestContext(
      {
        correlationId: 'corr-1',
        tenantId: 'tenant-1',
        actor: { kind: 'tenant', scope: 'tenant', userId: 'user-1', tenantId: 'tenant-1' },
      },
      () => new StructuredNestLogger().log('hello', 'TestContext'),
    );
    const line = spy.mock.calls[0]?.[0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      level: 'info',
      message: 'hello',
      request_id: 'corr-1',
      tenant_id: 'tenant-1',
      scope: 'tenant',
      actor_id: 'user-1',
    });
  });

  it('is null-safe outside request scope and never throws for unusual values', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(() => new StructuredNestLogger().error(circular, 'TestContext')).not.toThrow();
    const parsed = JSON.parse(spy.mock.calls[0]?.[0] as string) as Record<string, unknown>;
    expect(parsed['request_id']).toBeNull();
    expect(parsed['message']).toBe('non_string_log_message');
  });
});
