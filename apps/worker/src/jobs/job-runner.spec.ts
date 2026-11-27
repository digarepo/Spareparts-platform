import { describe, expect, it, vi } from 'vitest';
import { JobRetryableError, TenantJobRunner, type TenantJob } from './job-runner';

const context = {
  tenantId: 'tenant-123456',
  actorId: 'actor-123456',
  scope: 'tenant' as const,
  correlationId: 'corr-test',
};

describe('TenantJobRunner', () => {
  it('validates context before invoking the job handler', async () => {
    const handle = vi.fn(async () => 'ok');
    await expect(
      new TenantJobRunner().execute({ name: 'test_job', handle }, {}, undefined),
    ).rejects.toThrow('required');
    expect(handle).not.toHaveBeenCalled();
  });

  it('executes a valid tenant job once by default', async () => {
    const handle = vi.fn(async (_input: unknown, ctx: typeof context) => ctx.tenantId);
    const execution = await new TenantJobRunner().execute(
      { name: 'test_job', handle },
      {},
      context,
    );
    expect(execution.result).toBe('tenant-123456');
    expect(execution.record.attempts).toBe(1);
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('does not implicitly retry ordinary failures', async () => {
    const handle = vi.fn(async () => {
      throw new Error('ordinary failure');
    });
    await expect(
      new TenantJobRunner().execute(
        { name: 'test_job', handle, retryPolicy: { maxAttempts: 3, delayMs: 0 } },
        {},
        context,
      ),
    ).rejects.toThrow('ordinary failure');
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('retries only explicit retryable failures', async () => {
    let calls = 0;
    const job: TenantJob = {
      name: 'test_job',
      retryPolicy: { maxAttempts: 2, delayMs: 0 },
      async handle() {
        calls += 1;
        if (calls === 1) throw new JobRetryableError('temporary');
        return 'ok';
      },
    };
    const execution = await new TenantJobRunner().execute(job, {}, context);
    expect(execution.result).toBe('ok');
    expect(calls).toBe(2);
  });
});
