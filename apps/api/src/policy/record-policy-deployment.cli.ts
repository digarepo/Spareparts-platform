import { parseArgs } from 'node:util';
import { createPrismaClient } from '@spareparts/db/client';
import { recordPolicyDeployment } from './record-policy-deployment';

async function main() {
  const { values } = parseArgs({
    options: {
      deployment: { type: 'string' },
      actor: { type: 'string' },
      reason: { type: 'string' },
      help: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help) {
    process.stdout.write(
      'Usage: policies:record-deployment --deployment <unique-release-reference> --actor <deployment-identity> --reason <reason>\nRequires POLICY_DEPLOYMENT_DATABASE_URL for a trusted recorder connection and the deployed release environment. Records observation time, not activation time.\n',
    );
    return;
  }
  const db = createPrismaClient(process.env.POLICY_DEPLOYMENT_DATABASE_URL);
  try {
    const result = await recordPolicyDeployment(db, {
      deploymentRef: values.deployment,
      actor: values.actor,
      reason: values.reason,
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await db.$disconnect();
  }
}

void main().catch(() => {
  process.stderr.write(
    'Policy deployment recording failed. Verify arguments, deployment reference and recorder database access.\n',
  );
  process.exitCode = 1;
});
