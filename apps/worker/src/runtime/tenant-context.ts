import { randomUUID } from 'node:crypto';

export interface TenantJobContext {
  readonly tenantId: string;
  readonly actorId: string;
  readonly scope: 'tenant';
  readonly correlationId: string;
}

/** Validates and freezes tenant context before any job input or data access occurs. */
export function validateTenantJobContext(input: unknown): TenantJobContext {
  const value = input as Partial<TenantJobContext> | undefined;
  if (!value || typeof value !== 'object') throw new Error('Tenant job context is required');
  if (value.scope !== 'tenant') throw new Error('Tenant job context scope must be tenant');
  assertIdentifier(value.tenantId, 'tenantId');
  assertIdentifier(value.actorId, 'actorId');
  if (value.correlationId !== undefined && typeof value.correlationId !== 'string') {
    throw new Error('correlationId must be a string when supplied');
  }
  return Object.freeze({
    tenantId: value.tenantId,
    actorId: value.actorId,
    scope: 'tenant',
    correlationId: value.correlationId || randomUUID(),
  });
}

function assertIdentifier(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(value)) {
    throw new Error(`${name} must be a bounded operational identifier`);
  }
}
