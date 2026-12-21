import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComplianceUploadReaperService } from '../compliance-upload-reaper.service';

const mockStorage = {
  prepareUpload: vi.fn(),
  verifyObject: vi.fn(),
  readUrl: vi.fn(),
  deleteObject: vi.fn(),
  openReadStream: vi.fn(),
};

vi.mock('../../tenant-catalog/media/media-storage', () => ({
  createMediaStorage: () => mockStorage,
}));

const txQueue: Array<{ findMany?: unknown; updateMany?: unknown }> = [];

vi.mock('../../../prisma/auth-context.extension', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../prisma/auth-context.extension')>();
  return {
    ...original,
    AuthContextManager: {
      ...original.AuthContextManager,
      withContext: vi.fn(async (_ctx: unknown, operation: () => Promise<unknown>) => operation()),
      withRlsTransaction: vi.fn(
        async (_db: unknown, operation: (tx: unknown) => Promise<unknown>) => {
          return await operation({
            tenantComplianceDocument: {
              findMany: txQueue[0]?.findMany,
              updateMany: txQueue[0]?.updateMany,
            },
          });
        },
      ),
    },
  };
});

describe('ComplianceUploadReaperService', () => {
  const prisma = { db: {} };
  let service: ComplianceUploadReaperService;

  beforeEach(() => {
    vi.clearAllMocks();
    txQueue.length = 0;
    mockStorage.deleteObject.mockResolvedValue(undefined);
    service = new ComplianceUploadReaperService(prisma as never);
  });

  it('reaps abandoned rows whose object never arrived and deletes the orphan object', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: 'doc-1', objectKey: 'tenant/t/compliance/doc-1', byteSize: BigInt(1000) },
      ]);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    txQueue.push({ findMany, updateMany });
    mockStorage.verifyObject.mockResolvedValue({ exists: false, byteSize: 0 });

    const result = await service.sweep(new Date('2026-12-20T00:00:00Z'));

    expect(result.reaped).toBe(1);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'doc-1', status: 'pending_upload' }),
      }),
    );
    expect(mockStorage.deleteObject).toHaveBeenCalledWith('tenant/t/compliance/doc-1');
  });

  it('never reaps rows whose bytes fully arrived because they remain completable', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: 'doc-1', objectKey: 'tenant/t/compliance/doc-1', byteSize: BigInt(1000) },
      ]);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    txQueue.push({ findMany, updateMany });
    mockStorage.verifyObject.mockResolvedValue({ exists: true, byteSize: 1000 });

    const result = await service.sweep();

    expect(result.reaped).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
    expect(mockStorage.deleteObject).not.toHaveBeenCalled();
  });

  it('reaps rows with truncated interrupted transfers and removes partial objects', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: 'doc-1', objectKey: 'tenant/t/compliance/doc-1', byteSize: BigInt(1000) },
      ]);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    txQueue.push({ findMany, updateMany });
    mockStorage.verifyObject.mockResolvedValue({ exists: true, byteSize: 412 });

    const result = await service.sweep();

    expect(result.reaped).toBe(1);
    expect(mockStorage.deleteObject).toHaveBeenCalledWith('tenant/t/compliance/doc-1');
  });

  it('skips candidates when storage verification fails instead of reaping on error', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: 'doc-1', objectKey: 'tenant/t/compliance/doc-1', byteSize: BigInt(1000) },
      ]);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    txQueue.push({ findMany, updateMany });
    // A filesystem outage is not evidence of absence: the sweep must skip
    // the candidate rather than destroy a potentially valid row.
    mockStorage.verifyObject.mockRejectedValue(new Error('EIO: input/output error'));

    const result = await service.sweep();

    expect(result.reaped).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
    expect(mockStorage.deleteObject).not.toHaveBeenCalled();
  });

  it('leaves rows untouched when a concurrent completion wins the race', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: 'doc-1', objectKey: 'tenant/t/compliance/doc-1', byteSize: BigInt(1000) },
      ]);
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    txQueue.push({ findMany, updateMany });
    mockStorage.verifyObject.mockResolvedValue({ exists: false, byteSize: 0 });

    const result = await service.sweep();

    expect(result.reaped).toBe(0);
    expect(mockStorage.deleteObject).not.toHaveBeenCalled();
  });
});
