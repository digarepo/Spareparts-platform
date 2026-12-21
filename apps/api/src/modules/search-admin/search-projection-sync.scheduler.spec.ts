import { describe, expect, it, vi } from 'vitest';
import { SearchProjectionSyncScheduler } from './search-projection-sync.scheduler';

function fixture(provider: 'postgres' | 'elasticsearch') {
  const prisma = { db: {} };
  const sync = { runPass: vi.fn() };
  const scheduler = new SearchProjectionSyncScheduler(
    prisma as never,
    sync as never,
    provider,
  );
  return { scheduler, sync };
}

describe('SearchProjectionSyncScheduler provider posture', () => {
  it('never starts timers under the PostgreSQL provider even when sync is explicitly enabled', () => {
    const original = process.env.SEARCH_PROJECTION_SYNC_ENABLED;
    process.env.SEARCH_PROJECTION_SYNC_ENABLED = 'true';
    try {
      const { scheduler } = fixture('postgres');
      scheduler.onModuleInit();
      expect((scheduler as never as { timer: unknown }).timer).toBeUndefined();
      expect((scheduler as never as { initialTimer: unknown }).initialTimer).toBeUndefined();
    } finally {
      if (original === undefined) delete process.env.SEARCH_PROJECTION_SYNC_ENABLED;
      else process.env.SEARCH_PROJECTION_SYNC_ENABLED = original;
    }
  });

  it('starts timers under the Elasticsearch provider when sync is explicitly enabled', () => {
    const original = process.env.SEARCH_PROJECTION_SYNC_ENABLED;
    process.env.SEARCH_PROJECTION_SYNC_ENABLED = 'true';
    try {
      const { scheduler } = fixture('elasticsearch');
      scheduler.onModuleInit();
      expect((scheduler as never as { timer: unknown }).timer).toBeDefined();
      scheduler.onModuleDestroy();
    } finally {
      if (original === undefined) delete process.env.SEARCH_PROJECTION_SYNC_ENABLED;
      else process.env.SEARCH_PROJECTION_SYNC_ENABLED = original;
    }
  });
});
