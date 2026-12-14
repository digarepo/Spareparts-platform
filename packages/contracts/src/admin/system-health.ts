import { z } from 'zod';

/**
 * Platform system health contracts.
 *
 * @remarks
 * Read-only dependency posture reported by the API boundary. Each dependency
 * reports an explicit status; 'unknown' means the API could not evaluate the
 * signal rather than assuming health.
 */

export const AdminHealthStatusSchema = z.enum(['ok', 'degraded', 'unavailable', 'unknown']);
export type AdminHealthStatus = z.infer<typeof AdminHealthStatusSchema>;

export const AdminHealthDependencyIdSchema = z.enum([
  'api',
  'postgres',
  'redis',
  'search',
  'payments',
]);
export type AdminHealthDependencyId = z.infer<typeof AdminHealthDependencyIdSchema>;

export const AdminHealthDependencySchema = z.object({
  id: AdminHealthDependencyIdSchema,
  label: z.string().min(1).max(80),
  status: AdminHealthStatusSchema,
  /** Short operator-facing summary, never a stack trace or internal detail. */
  detail: z.string().max(200).nullable(),
});
export type AdminHealthDependency = z.infer<typeof AdminHealthDependencySchema>;

export const AdminSystemHealthResponseSchema = z.object({
  checkedAt: z.iso.datetime(),
  /** Rolled up from the worst dependency status. */
  overall: AdminHealthStatusSchema,
  dependencies: z.array(AdminHealthDependencySchema).length(5),
});
export type AdminSystemHealthResponse = z.infer<typeof AdminSystemHealthResponseSchema>;
