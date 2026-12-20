import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { getOperationalPolicyCatalog } from '../modules/policies-admin/policies-admin.service';
import { recordPolicyDeployment } from './record-policy-deployment';

const input = { deploymentRef: 'release-1', actor: 'ci:production', reason: 'Approved release' };
function fixture(existing: unknown[] = []) {
  const tx = {
    $executeRaw: vi.fn(),
    policyDeploymentSnapshot: {
      findMany: vi.fn().mockResolvedValue(existing),
      createMany: vi.fn(),
    },
  };
  const db = { $transaction: vi.fn((callback) => callback(tx)) } as unknown as PrismaClient;
  return { db, tx };
}
describe('recordPolicyDeployment', () => {
  it('records only enforced catalog values in one serialized transaction', async () => {
    const { db, tx } = fixture();
    expect((await recordPolicyDeployment(db, input)).created).toBe(true);
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    const rows = tx.policyDeploymentSnapshot.createMany.mock.calls[0]![0].data;
    expect(rows).toHaveLength(getOperationalPolicyCatalog().policies.length);
    expect(rows.map((row: { snapshot: unknown }) => row.snapshot)).toEqual(
      getOperationalPolicyCatalog().policies,
    );
    expect(new Set(rows.map((row: { correlationId: string }) => row.correlationId)).size).toBe(1);
    expect(rows[0]).not.toHaveProperty('recordedAt');
  });
  it('makes identical retries idempotent regardless of JSON key order', async () => {
    const existing = getOperationalPolicyCatalog().policies.map((policy) => ({
      ...input,
      policyId: policy.id,
      correlationId: 'original',
      snapshot: Object.fromEntries(Object.entries(policy).reverse()),
    }));
    const { db, tx } = fixture(existing);
    expect(await recordPolicyDeployment(db, input)).toEqual({
      created: false,
      correlationId: 'original',
    });
    expect(tx.policyDeploymentSnapshot.createMany).not.toHaveBeenCalled();
  });
  it('rejects reference reuse for different evidence or incomplete records', async () => {
    const { db, tx } = fixture([{ ...input, policyId: 'cart-lifetime', snapshot: {} }]);
    await expect(recordPolicyDeployment(db, input)).rejects.toThrow('different evidence');
    expect(tx.policyDeploymentSnapshot.createMany).not.toHaveBeenCalled();
  });
  it('requires deployment attribution before opening a transaction', async () => {
    const { db } = fixture();
    await expect(recordPolicyDeployment(db, { ...input, actor: ' ' })).rejects.toThrow();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
