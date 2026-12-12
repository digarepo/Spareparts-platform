import { isDeepStrictEqual } from 'node:util';
import type { PrismaClient } from '@prisma/client';
import { generateULID } from '@spareparts/contracts';
import { AdminPolicyDeploymentInputSchema } from '@spareparts/contracts/admin';
import { getOperationalPolicyCatalog } from '../modules/policies-admin/policies-admin.service';

export async function recordPolicyDeployment(db: PrismaClient, input: unknown) {
  const metadata = AdminPolicyDeploymentInputSchema.parse(input);
  const { policies } = getOperationalPolicyCatalog();
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(71308412)`;
    const existing = await tx.policyDeploymentSnapshot.findMany({
      where: { deploymentRef: metadata.deploymentRef },
      orderBy: { policyId: 'asc' },
    });
    if (existing.length) {
      const matches =
        existing.length === policies.length &&
        policies.every((policy) => {
          const row = existing.find((item) => item.policyId === policy.id);
          return (
            row &&
            row.actor === metadata.actor &&
            row.reason === metadata.reason &&
            isDeepStrictEqual(row.snapshot, policy)
          );
        });
      if (!matches) throw new Error('Deployment reference already records different evidence');
      return { created: false, correlationId: existing[0]!.correlationId };
    }
    const correlationId = generateULID();
    await tx.policyDeploymentSnapshot.createMany({
      data: policies.map((snapshot) => ({
        id: generateULID(),
        policyId: snapshot.id,
        ...metadata,
        correlationId,
        snapshot,
      })),
    });
    return { created: true, correlationId };
  });
}
