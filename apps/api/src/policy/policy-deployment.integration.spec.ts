import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  PoliciesAdminService,
  getOperationalPolicyCatalog,
} from '../modules/policies-admin/policies-admin.service';
import type { AuthService } from '../auth/auth.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { AuthContext } from '../prisma/auth-context.extension';
import { generateULID } from '@spareparts/contracts';
import { recordPolicyDeployment } from './record-policy-deployment';

const db = createPrismaClient(process.env.SEED_DATABASE_URL);
afterAll(() => db.$disconnect());
afterEach(() => vi.unstubAllEnvs());
const rollback = new Error('rollback policy evidence test');

describe('policy deployment persistence', () => {
  it('compares immutable deployed snapshots and current values over the real database boundary', async () => {
    await expect(
      db.$transaction(
        async (tx) => {
          const client = {
            $transaction: (fn: (value: typeof tx) => unknown) => fn(tx),
          } as unknown as PrismaClient;
          const service = new PoliciesAdminService(
            {
              getAuthorizationContext: async () => ({
                permissions: ['view:policies', 'view:audit'],
              }),
            } as unknown as AuthService,
            { db: tx } as unknown as PrismaService,
          );
          const auth = { accountId: 'test-recorder', scope: 'platform' } as AuthContext;
          const firstRef = `test-${generateULID()}`;
          const secondRef = `test-${generateULID()}`;
          vi.stubEnv('PAYMENT_RECONCILIATION_MIN_AGE_MINUTES', '5');
          await recordPolicyDeployment(client, {
            deploymentRef: firstRef,
            actor: 'test:recorder',
            reason: 'Rollback-only first snapshot',
          });
          vi.stubEnv('PAYMENT_RECONCILIATION_MIN_AGE_MINUTES', '7');
          await recordPolicyDeployment(client, {
            deploymentRef: secondRef,
            actor: 'test:recorder',
            reason: 'Rollback-only second snapshot',
          });
          const first = await tx.policyDeploymentSnapshot.findFirstOrThrow({
            where: { deploymentRef: firstRef, policyId: 'payment-reconciliation' },
          });
          const second = await tx.policyDeploymentSnapshot.findFirstOrThrow({
            where: { deploymentRef: secondRef, policyId: 'payment-reconciliation' },
          });
          const comparison = await service.getDiff(auth, 'payment-reconciliation', {
            from: first.id,
            to: second.id,
          });
          expect(comparison.changes).toContainEqual(
            expect.objectContaining({
              path: '/settings/defaultMinimumAgeMinutes/value',
              before: 5,
              after: 7,
            }),
          );
          expect(
            (
              await service.getDiff(auth, 'payment-reconciliation', {
                from: second.id,
                to: 'current',
              })
            ).changes,
          ).toEqual([]);
          vi.stubEnv('PAYMENT_RECONCILIATION_MIN_AGE_MINUTES', '9');
          expect(
            (
              await service.getDiff(auth, 'payment-reconciliation', {
                from: second.id,
                to: 'current',
              })
            ).changes,
          ).toContainEqual(expect.objectContaining({ before: 7, after: 9 }));
          expect((await service.getAuditEvent(auth, first.id)).event.deploymentRef).toBe(firstRef);
          await expect(
            service.getDiff(auth, 'cart-lifetime', { from: first.id, to: second.id }),
          ).rejects.toThrow('snapshot not found');
          throw rollback;
        },
        { timeout: 15000 },
      ),
    ).rejects.toBe(rollback);
  });
  it('records atomic snapshots, supports retries, enforces RLS and rolls back test evidence', async () => {
    await expect(
      db.$transaction(async (tx) => {
        const client = {
          $transaction: (fn: (value: typeof tx) => unknown) => fn(tx),
        } as unknown as PrismaClient;
        const deploymentRef = `test-${generateULID()}`;
        const metadata = {
          deploymentRef,
          actor: 'test:recorder',
          reason: 'Rollback-only verification',
        };
        expect((await recordPolicyDeployment(client, metadata)).created).toBe(true);
        expect((await recordPolicyDeployment(client, metadata)).created).toBe(false);
        const rows = await tx.policyDeploymentSnapshot.findMany({ where: { deploymentRef } });
        expect(rows).toHaveLength(getOperationalPolicyCatalog().policies.length);
        expect(new Set(rows.map((row) => row.recordedAt.toISOString())).size).toBe(1);
        await tx.$executeRawUnsafe('SET LOCAL ROLE spareparts_app');
        await tx.$executeRaw`SELECT set_config('app.actor_kind', 'tenant', true)`;
        expect(
          await tx.policyDeploymentSnapshot.findMany({ where: { deploymentRef } }),
        ).toHaveLength(0);
        await tx.$executeRaw`SELECT set_config('app.actor_kind', 'platform', true)`;
        expect(
          await tx.policyDeploymentSnapshot.findMany({ where: { deploymentRef } }),
        ).toHaveLength(getOperationalPolicyCatalog().policies.length);
        const [permissions] = await tx.$queryRaw<
          Array<{ insert: boolean; update: boolean; delete: boolean }>
        >`
        SELECT has_table_privilege(current_user, 'policy_deployment_snapshots', 'INSERT') AS insert,
          has_table_privilege(current_user, 'policy_deployment_snapshots', 'UPDATE') AS update,
          has_table_privilege(current_user, 'policy_deployment_snapshots', 'DELETE') AS delete`;
        expect(permissions).toEqual({ insert: false, update: false, delete: false });
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  });
  it('rejects privileged mutation through an immutability trigger', async () => {
    await expect(
      db.$transaction(async (tx) => {
        const client = {
          $transaction: (fn: (value: typeof tx) => unknown) => fn(tx),
        } as unknown as PrismaClient;
        const deploymentRef = `test-${generateULID()}`;
        await recordPolicyDeployment(client, {
          deploymentRef,
          actor: 'test:recorder',
          reason: 'Rollback-only verification',
        });
        await tx.policyDeploymentSnapshot.updateMany({
          where: { deploymentRef },
          data: { reason: 'changed' },
        });
      }),
    ).rejects.toThrow('immutable');
  });
});
