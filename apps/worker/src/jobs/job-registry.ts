import type { TenantJob } from './job-runner';

export class TenantJobRegistry {
  private readonly jobs = new Map<string, TenantJob<any, any>>();

  register(job: TenantJob<any, any>): void {
    if (this.jobs.has(job.name)) throw new Error(`Duplicate tenant job registration: ${job.name}`);
    this.jobs.set(job.name, job);
  }

  get(name: string): TenantJob<any, any> {
    const job = this.jobs.get(name);
    if (!job) throw new Error(`Unknown tenant job: ${name}`);
    return job;
  }

  names(): string[] {
    return [...this.jobs.keys()].sort();
  }
}
