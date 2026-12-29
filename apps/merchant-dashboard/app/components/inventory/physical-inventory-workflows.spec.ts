import { describe, expect, it } from 'vitest';

import { ApiError } from '../../lib/api';
import {
  clearPersistentOperationId,
  isPhysicalOperationConflictError,
  parseWholeQuantityInput,
  physicalSaleFailure,
  physicalSaleSuccessOutcome,
  resolvePersistentOperationId,
  stockCountFailure,
  stockCountSuccessOutcome,
} from './physical-inventory-workflows';

describe('physical inventory outcome normalization', () => {
  it('retains operation identity across dialog remounts until a confirmed outcome clears it', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => {
        values.delete(key);
      },
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const firstId = '01K00000000000000000000050';
    const secondId = '01K00000000000000000000051';
    const ids = [firstId, secondId];

    const first = resolvePersistentOperationId(storage, 'operation-key', () => ids.shift()!);
    const remount = resolvePersistentOperationId(storage, 'operation-key', () => ids.shift()!);
    expect(first).toBe(firstId);
    expect(remount).toBe(firstId);

    clearPersistentOperationId(storage, 'operation-key');
    const nextOperation = resolvePersistentOperationId(
      storage,
      'operation-key',
      () => ids.shift()!,
    );
    expect(nextOperation).toBe(secondId);
  });

  it('replaces corrupted persisted operation identity instead of reusing it', () => {
    const values = new Map<string, string>([['operation-key', 'not-a-ulid']]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => {
        values.delete(key);
      },
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const replacement = '01K00000000000000000000052';

    expect(resolvePersistentOperationId(storage, 'operation-key', () => replacement)).toBe(
      replacement,
    );
    expect(values.get('operation-key')).toBe(replacement);
  });
  it('never presents network failure as a successful physical sale and preserves retry guidance', () => {
    const outcome = physicalSaleFailure(
      new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'The API is unreachable.' }),
    );

    expect(outcome.status).toBe('error');
    expect(outcome.title).toBe('Sale not confirmed');
    expect(outcome.description).toContain('No successful sale should be assumed');
    expect(outcome.description).toContain('cannot record the sale twice');
  });

  it('rejects decimal quantity text instead of truncating it', () => {
    expect(parseWholeQuantityInput('1.5')).toBeNaN();
    expect(parseWholeQuantityInput('1e2')).toBeNaN();
    expect(parseWholeQuantityInput(' 2 ')).toBe(2);
    expect(parseWholeQuantityInput('0')).toBe(0);
  });

  it('distinguishes operation-identity conflicts from retryable inventory-state conflicts', () => {
    const operationConflict = new ApiError({
      status: 409,
      code: 'HTTP_409',
      message: 'Conflict',
      details: {
        ok: false,
        error: {
          code: 'CONFLICT',
          message: 'Operation ID was already used for a different physical sale',
          details: { reason: 'operation_id_conflict' },
        },
      },
    });
    const inventoryConflict = new ApiError({
      status: 409,
      code: 'HTTP_409',
      message: 'Conflict',
      details: {
        ok: false,
        error: {
          code: 'CONFLICT',
          message: 'Insufficient available stock for the physical sale',
        },
      },
    });

    const directDetailsConflict = new ApiError({
      status: 409,
      code: 'CONFLICT',
      message: 'Operation ID conflict',
      details: { reason: 'operation_id_conflict' },
    });

    expect(isPhysicalOperationConflictError(operationConflict)).toBe(true);
    expect(isPhysicalOperationConflictError(directDetailsConflict)).toBe(true);
    expect(isPhysicalOperationConflictError(inventoryConflict)).toBe(false);
    expect(isPhysicalOperationConflictError(new Error('local failure'))).toBe(false);
  });

  it('normalizes conflict failure without rendering a raw backend message', () => {
    const outcome = physicalSaleFailure(
      new ApiError({
        status: 409,
        code: 'HTTP_409',
        message: 'internal database detail that must not render',
      }),
    );

    expect(outcome.status).toBe('error');
    expect(outcome.description).toContain('conflicts with current inventory or operation evidence');
    expect(outcome.description).not.toContain('internal database detail');
  });

  it('distinguishes a duplicate retry response from a newly recorded sale', () => {
    const duplicate = physicalSaleSuccessOutcome({
      success: true,
      duplicate: true,
      sale: {
        id: '01K00000000000000000000030',
        operationId: '01K00000000000000000000031',
        catalogVariantId: '01K00000000000000000000032',
        productName: 'Brake pads',
        variantName: 'Front set',
        sku: 'BRK-001',
        quantity: 2,
        channel: 'walk_in',
        reference: null,
        staffAccountId: '01K00000000000000000000033',
        status: 'completed',
        reversal: null,
        createdAt: '2026-12-24T08:00:00.000Z',
      },
      quantities: { onHand: 13, reserved: 1, allocated: 0, available: 12 },
      auditReference: 'audit-1',
      correlationReference: 'corr-1',
    });

    expect(duplicate.status).toBe('success');
    expect(duplicate.title).toBe('Sale already recorded');
    expect(duplicate.description).toContain('original movement');
    expect(duplicate.description).toContain('12');
    expect(duplicate.auditReference).toBe('audit-1');
    expect(duplicate.correlationId).toBe('corr-1');
  });

  it('normalizes stock-count failure and success without implying quantity mutation', () => {
    const failure = stockCountFailure(
      new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'The API is unreachable.' }),
    );
    expect(failure.status).toBe('error');
    expect(failure.description).toContain('No completed count should be assumed');

    const success = stockCountSuccessOutcome({
      success: true,
      duplicate: false,
      count: {
        id: '01K00000000000000000000040',
        operationId: '01K00000000000000000000041',
        catalogVariantId: '01K00000000000000000000032',
        productName: 'Brake pads',
        variantName: 'Front set',
        sku: 'BRK-001',
        countedQuantity: 1,
        systemOnHandQuantity: 4,
        systemReservedQuantity: 1,
        systemAllocatedQuantity: 1,
        discrepancy: -3,
        committedShortfall: 1,
        notes: null,
        countedByAccountId: '01K00000000000000000000033',
        createdAt: '2026-12-24T08:00:00.000Z',
      },
      quantities: { onHand: 4, reserved: 1, allocated: 1, available: 2 },
      auditReference: 'count-1',
      correlationReference: 'corr-2',
    });
    expect(success.status).toBe('success');
    expect(success.title).toBe('Stock count recorded');
    expect(success.description).toContain('did not change stock');
    expect(success.description).toContain('shortfall is 1');
  });
});
