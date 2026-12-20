import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import type { InternalSystemContext } from '../../prisma/auth-context.extension';
import { createMediaStorage, type MediaStorage } from '../tenant-catalog/media/media-storage';
import { abandonedUploadRetentionMs } from './compliance-upload-retention';

const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const SWEEP_BATCH_SIZE = 100;

const SYSTEM_CONTEXT: InternalSystemContext = {
  accountId: 'compliance-upload-reaper',
  identityId: 'compliance-upload-reaper',
  scope: 'system',
  isInternalSystem: true,
  systemType: 'cron',
  reason: 'bounded reaping of abandoned incomplete compliance uploads',
};

/**
 * Bounded reaper for abandoned compliance document uploads.
 *
 * @remarks
 * - **Eligibility:** rows still `pending_upload` whose creation is older than
 *   the configured retention window (initially 24h). Rows whose object fully
 *   arrived are never reaped — they remain completable through resume.
 * - **Race protection:** completion transitions rows inside a transaction;
 *   the reaper re-checks `status = 'pending_upload'` in the same atomic
 *   `updateMany` that marks the row deleted, so a concurrent completion
 *   always wins and no object serving an active document is ever removed.
 * - **Bounded work:** each sweep processes at most 100 candidates.
 * - **Storage hygiene:** orphaned object bytes are deleted best-effort only
 *   after the row leaves the active posture; storage errors never fail the
 *   sweep.
 */
@Injectable()
export class ComplianceUploadReaperService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ComplianceUploadReaperService.name);
  private readonly storage: MediaStorage = createMediaStorage();
  private timer: NodeJS.Timeout | null = null;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      void this.sweep().catch((error) =>
        this.logger.warn(`compliance upload sweep failed: ${String(error)}`),
      );
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Runs one bounded reaping pass. Exposed for tests and manual invocation. */
  async sweep(now: Date = new Date()): Promise<{ reaped: number }> {
    const cutoff = new Date(now.getTime() - abandonedUploadRetentionMs());
    const candidates = await AuthContextManager.withContext(SYSTEM_CONTEXT, async () => {
      return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as typeof this.prisma.db;
        return await tx.tenantComplianceDocument.findMany({
          where: { status: 'pending_upload', deletedAt: null, createdAt: { lt: cutoff } },
          select: { id: true, objectKey: true, byteSize: true },
          take: SWEEP_BATCH_SIZE,
          orderBy: { createdAt: 'asc' },
        });
      });
    });

    let reaped = 0;
    for (const candidate of candidates) {
      // Never reap rows whose bytes fully arrived: they are completable
      // through the resume flow, not abandoned garbage. Partial or absent
      // objects make the row eligible.
      let stored: { exists: boolean; byteSize: number };
      try {
        stored = await this.storage.verifyObject(candidate.objectKey);
      } catch (error) {
        // A storage failure is not evidence of absence: reaping on error
        // would delete valid rows during a filesystem or volume outage.
        // Skip the candidate and let the next sweep reconsider it.
        this.logger.warn(
          `skipping compliance upload candidate: storage verification failed (${String(error)})`,
        );
        continue;
      }
      if (stored.exists && stored.byteSize === Number(candidate.byteSize)) continue;

      const updated = await AuthContextManager.withContext(SYSTEM_CONTEXT, async () => {
        return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
          const tx = txUnknown as typeof this.prisma.db;
          return await tx.tenantComplianceDocument.updateMany({
            where: { id: candidate.id, status: 'pending_upload', deletedAt: null },
            data: { status: 'deleted', deletedAt: now },
          });
        });
      });
      if (updated.count === 0) continue; // a concurrent completion won; leave it alone

      await this.storage.deleteObject(candidate.objectKey).catch(() => undefined);
      reaped += 1;
    }
    if (reaped > 0) {
      this.logger.log(`reaped ${reaped} abandoned compliance upload(s)`);
    }
    return { reaped };
  }
}
