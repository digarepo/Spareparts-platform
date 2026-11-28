import type { z } from 'zod';

import { ContractValidationError } from '../api/errors';
import { reportContractValidationDiagnostic } from './diagnostics';

export interface ResponseContractContext {
  method: string;
  path: string;
  correlationId?: string;
}

export function validateResponseContract<T>(
  schema: z.ZodType<T>,
  payload: unknown,
  context: ResponseContractContext,
): T {
  const parsed = schema.safeParse(payload);
  if (parsed.success) return parsed.data;

  const safePath = context.path.split('?')[0];
  const operation = `${context.method} ${safePath}`;
  const issuePaths = parsed.error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)';
    return `${path}:${issue.code}`;
  });

  reportContractValidationDiagnostic({
    operation,
    correlationId: context.correlationId,
    issueCount: parsed.error.issues.length,
    issuePaths,
  });

  throw new ContractValidationError(
    `Unexpected response shape from ${operation}`,
    context.correlationId,
    { operation, issuePaths },
  );
}
