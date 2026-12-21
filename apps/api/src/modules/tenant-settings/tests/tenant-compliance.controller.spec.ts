import { Readable } from 'stream';

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { TenantComplianceController } from '../tenant-compliance.controller';

/** Produces a readable stream of a valid PDF file prefix. */
function pdfStream() {
  return Readable.from([Buffer.from('%PDF-1.7 fake-pdf-body-bytes')]);
}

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

const rlsTxQueue: unknown[] = [];

vi.mock('../../../prisma/auth-context.extension', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../prisma/auth-context.extension')>();
  return {
    ...original,
    AuthContextManager: {
      ...original.AuthContextManager,
      withRlsTransaction: vi.fn(
        async (_db: unknown, operation: (tx: unknown) => Promise<unknown>) => {
          const tx = rlsTxQueue[0] ?? {};
          return await operation(tx);
        },
      ),
    },
  };
});

const tenantAuth = {
  accountId: 'account-1',
  identityId: 'identity-1',
  scope: 'tenant' as const,
  tenantId: 'tenant-1',
};

const mockContext = { correlationId: 'corr-test-123' };

function makeRequest(auth: unknown) {
  return { auth } as never;
}

describe('TenantComplianceController', () => {
  let controller: TenantComplianceController;
  const prisma = { db: {} };

  beforeEach(() => {
    vi.clearAllMocks();
    rlsTxQueue.length = 0;
    mockStorage.openReadStream.mockImplementation(async () => pdfStream());
    controller = new TenantComplianceController(prisma as never);
  });

  it('rejects upload intents without a tenant authentication context', async () => {
    await expect(
      controller.createUploadIntent(
        {
          documentType: 'business_license',
          fileName: 'license.pdf',
          contentType: 'application/pdf',
          byteSize: 1000,
          contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        makeRequest(undefined),
        mockContext as never,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      controller.createUploadIntent(
        {
          documentType: 'business_license',
          fileName: 'license.pdf',
          contentType: 'application/pdf',
          byteSize: 1000,
          contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        makeRequest({ accountId: 'a', scope: 'platform' }),
        mockContext as never,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects invalid document types, content types, and oversize declarations through contract validation', async () => {
    await expect(
      controller.createUploadIntent(
        {
          documentType: 'passport_scan',
          fileName: 'license.pdf',
          contentType: 'application/pdf',
          byteSize: 1000,
          contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        makeRequest(tenantAuth),
        mockContext as never,
      ),
    ).rejects.toThrow();

    await expect(
      controller.createUploadIntent(
        {
          documentType: 'business_license',
          fileName: 'license.html',
          contentType: 'text/html',
          byteSize: 1000,
          contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        makeRequest(tenantAuth),
        mockContext as never,
      ),
    ).rejects.toThrow();

    await expect(
      controller.createUploadIntent(
        {
          documentType: 'business_license',
          fileName: 'license.pdf',
          contentType: 'application/pdf',
          byteSize: 11 * 1024 * 1024,
          contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        makeRequest(tenantAuth),
        mockContext as never,
      ),
    ).rejects.toThrow();
  });

  it('creates the pending document and returns a contract-validated upload target', async () => {
    const create = vi.fn().mockResolvedValue({});
    const findFirst = vi.fn().mockResolvedValue(null);
    const $executeRaw = vi.fn().mockResolvedValue(1);
    rlsTxQueue.push({ tenantComplianceDocument: { create, findFirst }, $executeRaw });
    mockStorage.prepareUpload.mockResolvedValue({
      uploadUrl:
        'http://localhost:3000/catalog/media-upload/tenant/tenant-1/compliance/doc-1?token=x',
      uploadMethod: 'PUT',
      uploadHeaders: { 'content-type': 'application/pdf' },
      expiresAt: new Date('2026-12-03T15:00:00.000Z'),
    });

    const result = await controller.createUploadIntent(
      {
        documentType: 'business_license',
        fileName: 'license.pdf',
        contentType: 'application/pdf',
        byteSize: 1000,
        contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
      makeRequest(tenantAuth),
      mockContext as never,
    );

    // Insertion is the atomic conflict-safe raw statement, not the naive
    // create: concurrency convergence is enforced by the partial unique
    // index through ON CONFLICT DO NOTHING.
    expect($executeRaw).toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(result.uploadMethod).toBe('PUT');
    expect(result.correlationReference).toBe('corr-test-123');
    expect(result.documentId).toBeTruthy();
  });

  it('fails completion when stored bytes do not match the declaration', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'doc-1',
      objectKey: 'tenant/tenant-1/compliance/doc-1',
      byteSize: BigInt(1000),
      contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      status: 'pending_upload',
      contentType: 'application/pdf',
    });
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst } });
    mockStorage.verifyObject.mockResolvedValue({ exists: true, byteSize: 999 });

    await expect(
      controller.completeUpload('doc-1', {}, makeRequest(tenantAuth), mockContext as never),
    ).rejects.toThrow(ForbiddenException);
  });

  it('fails completion closed when the document does not exist', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst } });

    await expect(
      controller.completeUpload('missing', {}, makeRequest(tenantAuth), mockContext as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('activates the document when stored bytes match the declaration', async () => {
    const update = vi.fn().mockResolvedValue({
      id: 'doc-1',
      documentType: 'business_license',
      status: 'active',
      fileName: 'license.pdf',
      contentType: 'application/pdf',
      byteSize: BigInt(1000),
      contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      uploadedBy: 'account-1',
      createdAt: new Date('2026-12-03T14:00:00.000Z'),
    });
    const findFirst = vi.fn().mockResolvedValue({
      id: 'doc-1',
      objectKey: 'tenant/tenant-1/compliance/doc-1',
      byteSize: BigInt(1000),
      contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      status: 'pending_upload',
      contentType: 'application/pdf',
    });
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst, update } });
    mockStorage.verifyObject.mockResolvedValue({ exists: true, byteSize: 1000 });

    const result = await controller.completeUpload(
      'doc-1',
      {},
      makeRequest(tenantAuth),
      mockContext as never,
    );

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'active' } }));
    expect(result.document.status).toBe('active');
    expect(result.correlationReference).toBe('corr-test-123');
  });

  it('atomically supersedes the replaced document inside the completion transaction', async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'doc-new',
        objectKey: 'tenant/tenant-1/compliance/doc-new',
        byteSize: BigInt(1000),
        contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        documentType: 'business_license',
        status: 'pending_upload',
        contentType: 'application/pdf',
      })
      .mockResolvedValueOnce({
        id: 'doc-old',
        documentType: 'business_license',
      });
    const update = vi.fn().mockResolvedValue({
      id: 'doc-new',
      documentType: 'business_license',
      status: 'active',
      fileName: 'license-new.pdf',
      contentType: 'application/pdf',
      byteSize: BigInt(1000),
      contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      uploadedBy: 'account-1',
      createdAt: new Date('2026-12-03T14:00:00.000Z'),
    });
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst, update } });
    mockStorage.verifyObject.mockResolvedValue({ exists: true, byteSize: 1000 });

    const result = await controller.completeUpload(
      'doc-new',
      { replacesDocumentId: 'doc-old' },
      makeRequest(tenantAuth),
      mockContext as never,
    );

    expect(update).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { id: 'doc-old' },
        data: { status: 'superseded' },
      }),
    );
    expect(update).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { id: 'doc-new' },
        data: { status: 'active' },
      }),
    );
    expect(result.document.status).toBe('active');
  });

  it('rejects a replacement across document types', async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'doc-new',
        objectKey: 'tenant/tenant-1/compliance/doc-new',
        byteSize: BigInt(1000),
        contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        documentType: 'business_license',
        status: 'pending_upload',
        contentType: 'application/pdf',
      })
      .mockResolvedValueOnce({
        id: 'doc-old',
        documentType: 'tin_certificate',
      });
    const update = vi.fn();
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst, update } });
    mockStorage.verifyObject.mockResolvedValue({ exists: true, byteSize: 1000 });

    await expect(
      controller.completeUpload(
        'doc-new',
        { replacesDocumentId: 'doc-old' },
        makeRequest(tenantAuth),
        mockContext as never,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects replacement of a document that is not active evidence', async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'doc-new',
        objectKey: 'tenant/tenant-1/compliance/doc-new',
        byteSize: BigInt(1000),
        contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        documentType: 'business_license',
        status: 'pending_upload',
        contentType: 'application/pdf',
      })
      .mockResolvedValueOnce(null);
    const update = vi.fn();
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst, update } });
    mockStorage.verifyObject.mockResolvedValue({ exists: true, byteSize: 1000 });

    await expect(
      controller.completeUpload(
        'doc-new',
        { replacesDocumentId: 'doc-gone' },
        makeRequest(tenantAuth),
        mockContext as never,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });

  it('scopes document listing to the authenticated tenant', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    rlsTxQueue.push({ tenantComplianceDocument: { findMany } });

    const result = await controller.listDocuments(makeRequest(tenantAuth));

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', deletedAt: null },
      }),
    );
    expect(result.documents).toEqual([]);
  });

  it('soft-deletes documents with a correlation reference', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 'doc-1' });
    const update = vi.fn().mockResolvedValue({});
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst, update } });

    const result = await controller.deleteDocument(
      'doc-1',
      makeRequest(tenantAuth),
      mockContext as never,
    );

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'doc-1' },
        data: expect.objectContaining({ status: 'deleted' }),
      }),
    );
    expect(result.deleted).toBe(true);
    expect(result.correlationReference).toBe('corr-test-123');
  });

  it('rejects delete for missing documents without writing state', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const update = vi.fn();
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst, update } });

    await expect(
      controller.deleteDocument('missing', makeRequest(tenantAuth), mockContext as never),
    ).rejects.toThrow(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });

  it('reuses the existing incomplete row for repeated identical submissions instead of duplicating', async () => {
    const create = vi.fn().mockResolvedValue({});
    const findFirst = vi.fn().mockResolvedValue({
      id: 'doc-existing',
      objectKey: 'tenant/tenant-1/compliance/doc-existing',
    });
    rlsTxQueue.push({ tenantComplianceDocument: { create, findFirst } });
    mockStorage.prepareUpload.mockResolvedValue({
      uploadUrl: 'http://localhost:3000/catalog/media-upload/x?token=y',
      uploadMethod: 'PUT',
      uploadHeaders: { 'content-type': 'application/pdf' },
      expiresAt: new Date('2026-12-03T15:00:00.000Z'),
    });

    const result = await controller.createUploadIntent(
      {
        documentType: 'business_license',
        fileName: 'license.pdf',
        contentType: 'application/pdf',
        byteSize: 1000,
        contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
      makeRequest(tenantAuth),
      mockContext as never,
    );

    expect(create).not.toHaveBeenCalled();
    expect(result.documentId).toBe('doc-existing');
  });

  it('re-signs the upload target for an incomplete document through resume', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'doc-1',
      objectKey: 'tenant/tenant-1/compliance/doc-1',
      status: 'pending_upload',
      contentType: 'application/pdf',
      byteSize: BigInt(1000),
      contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    });
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst } });
    mockStorage.prepareUpload.mockResolvedValue({
      uploadUrl: 'http://localhost:3000/catalog/media-upload/x?token=resume',
      uploadMethod: 'PUT',
      uploadHeaders: { 'content-type': 'application/pdf' },
      expiresAt: new Date('2026-12-03T15:00:00.000Z'),
    });

    const result = await controller.resumeUpload(
      'doc-1',
      makeRequest(tenantAuth),
      mockContext as never,
    );

    expect(result.documentId).toBe('doc-1');
    expect(mockStorage.prepareUpload).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'tenant/tenant-1/compliance/doc-1' }),
    );
  });

  it('rejects resume for documents that are not incomplete uploads', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'doc-1',
      objectKey: 'tenant/tenant-1/compliance/doc-1',
      status: 'active',
    });
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst } });

    await expect(
      controller.resumeUpload('doc-1', makeRequest(tenantAuth), mockContext as never),
    ).rejects.toThrow(ForbiddenException);
  });

  it('returns active documents unchanged on completion retry', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'doc-1',
      objectKey: 'tenant/tenant-1/compliance/doc-1',
      status: 'active',
      documentType: 'business_license',
      fileName: 'license.pdf',
      contentType: 'application/pdf',
      byteSize: BigInt(1000),
      contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      uploadedBy: 'account-1',
      createdAt: new Date('2026-12-03T14:00:00.000Z'),
    });
    const update = vi.fn();
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst, update } });

    const result = await controller.completeUpload(
      'doc-1',
      {},
      makeRequest(tenantAuth),
      mockContext as never,
    );

    expect(update).not.toHaveBeenCalled();
    expect(mockStorage.verifyObject).not.toHaveBeenCalled();
    expect(result.document.status).toBe('active');
  });

  it('rejects completion when the stored content does not match the declared format', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'doc-1',
      objectKey: 'tenant/tenant-1/compliance/doc-1',
      byteSize: BigInt(1000),
      contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      status: 'pending_upload',
      contentType: 'application/pdf',
    });
    const update = vi.fn();
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst, update } });
    mockStorage.verifyObject.mockResolvedValue({ exists: true, byteSize: 1000 });
    mockStorage.openReadStream.mockImplementation(async () =>
      Readable.from([Buffer.from('<html>not a pdf at all</html>')]),
    );

    await expect(
      controller.completeUpload('doc-1', {}, makeRequest(tenantAuth), mockContext as never),
    ).rejects.toThrow(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects completion when the object never reached storage', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'doc-1',
      objectKey: 'tenant/tenant-1/compliance/doc-1',
      byteSize: BigInt(1000),
      contentSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      status: 'pending_upload',
      contentType: 'application/pdf',
    });
    rlsTxQueue.push({ tenantComplianceDocument: { findFirst } });
    mockStorage.verifyObject.mockResolvedValue({ exists: false, byteSize: 0 });

    await expect(
      controller.completeUpload('doc-1', {}, makeRequest(tenantAuth), mockContext as never),
    ).rejects.toThrow(/not reached storage/);
  });
});
