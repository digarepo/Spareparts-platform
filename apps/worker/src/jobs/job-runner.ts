import { formatStructuredLog, safeObserve } from '@spareparts/observability';
import { validateTenantJobContext, type TenantJobContext } from '../runtime/tenant-context';

export class JobRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JobRetryableError';
  }
}

export interface ExplicitRetryPolicy {
  maxAttempts: number;
  delayMs: number;
}

export interface TenantJob<TInput = unknown, TResult = unknown> {
  name: string;
  retryPolicy?: ExplicitRetryPolicy;
  handle: (input: TInput, context: TenantJobContext) => Promise<TResult>;
}

export interface JobExecutionRecord {
  jobName: string;
  tenantId: string;
  actorId: string;
  correlationId: string;
  attempts: number;
  outcome: 'succeeded' | 'failed';
  durationMs: number;
  errorName?: string;
}

/**
 * Explicit tenant-scoped job runner.
 *
 * Context is validated before the handler is invoked. There are no implicit
 * retries: a job executes once unless it declares an explicit retry policy and
 * the failure is marked retryable by the job itself.
 */
export class TenantJobRunner {
  async execute<TInput, TResult>(
    job: TenantJob<TInput, TResult>,
    input: TInput,
    contextInput: unknown,
  ): Promise<{ result?: TResult; record: JobExecutionRecord }> {
    if (!job?.name || typeof job.handle !== 'function') {
      throw new Error('A named tenant job handler is required');
    }
    const context = validateTenantJobContext(contextInput);
    const retryPolicy = validateRetryPolicy(job.retryPolicy);
    const maxAttempts = retryPolicy?.maxAttempts ?? 1;
    const started = performance.now();
    let attempts = 0;
    let lastError: unknown;

    while (attempts < maxAttempts) {
      attempts += 1;
      try {
        const result = await job.handle(input, context);
        const record = this.record(job, context, attempts, 'succeeded', started);
        this.audit(record);
        return { result, record };
      } catch (error) {
        lastError = error;
        const retryable = error instanceof JobRetryableError;
        if (!retryPolicy || !retryable || attempts >= maxAttempts) break;
        await sleep(retryPolicy.delayMs);
      }
    }

    const record = this.record(job, context, attempts, 'failed', started, lastError);
    this.audit(record);
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private record(
    job: TenantJob<any, any>,
    context: TenantJobContext,
    attempts: number,
    outcome: 'succeeded' | 'failed',
    started: number,
    error?: unknown,
  ): JobExecutionRecord {
    return {
      jobName: job.name,
      tenantId: context.tenantId,
      actorId: context.actorId,
      correlationId: context.correlationId,
      attempts,
      outcome,
      durationMs: Math.round(performance.now() - started),
      errorName: error instanceof Error ? error.name : undefined,
    };
  }

  private audit(record: JobExecutionRecord): void {
    safeObserve('tenant_job_execution_log', () => {
      const line = formatStructuredLog(
        record.outcome === 'succeeded' ? 'info' : 'error',
        'tenant job execution completed',
        {
          correlationId: record.correlationId,
          tenantId: record.tenantId,
          actor: { scope: 'tenant', accountId: record.actorId },
        },
        { type: 'tenant_job_execution', ...record },
      );
      if (record.outcome === 'succeeded') console.log(line);
      else console.error(line);
    });
  }
}

function validateRetryPolicy(policy?: ExplicitRetryPolicy): ExplicitRetryPolicy | undefined {
  if (!policy) return undefined;
  if (!Number.isInteger(policy.maxAttempts) || policy.maxAttempts < 1 || policy.maxAttempts > 10) {
    throw new Error('Job retry maxAttempts must be an integer between 1 and 10');
  }
  if (!Number.isInteger(policy.delayMs) || policy.delayMs < 0 || policy.delayMs > 60_000) {
    throw new Error('Job retry delayMs must be an integer between 0 and 60000');
  }
  return Object.freeze({ ...policy });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
