import type { z } from 'zod';

import { ContractValidationError } from '../api/errors';

/**
 * Boundary helpers for contract validation (STOREUI12-003).
 *
 * @remarks
 * - Validated data renders; invalid data becomes an explicit error —
 *   never fabricated fallbacks.
 */

export function parseOrThrow<T>(
  schema: z.ZodType<T>,
  data: unknown,
  context: string,
): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new ContractValidationError(
      `Contract validation failed at ${context}`,
    );
  }
  return result.data;
}
