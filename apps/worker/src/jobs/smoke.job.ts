import type { TenantJob } from './job-runner';

/** Minimal tenant-scoped smoke job proving context propagation without domain mutation. */
export const tenantContextSmokeJob: TenantJob<{ message?: string }, { accepted: true }> = {
  name: 'tenant_context_smoke',
  async handle(_input, context) {
    if (!context.tenantId) throw new Error('Tenant context missing');
    return { accepted: true };
  },
};
