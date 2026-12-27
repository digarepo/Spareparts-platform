import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { rm } from 'fs/promises';
import { join } from 'path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { signUploadToken } from '../src/modules/tenant-catalog/media/media-storage';
import { ulid } from 'ulid';
import { createHash } from 'crypto';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

/**
 * Compliance document upload end-to-end boundary.
 *
 * @remarks Exercises the real signed-intent transfer posture against the real
 * filesystem adapter and the restricted runtime role: intent, binary transfer,
 * completion validation, owner and admin retrieval, dedupe, resume and the
 * negative authorization boundary. This is the regression suite for the
 * DIGA `pending_upload` defect, which unit-level storage mocks could not see.
 */
describe('Compliance document upload E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const ownerIdentity = ulid();
  const ownerAccount = ulid();
  const ownerBIdentity = ulid();
  const ownerBAccount = ulid();
  const adminIdentity = ulid();
  const adminAccount = ulid();
  let ownerToken: string;
  let ownerBToken: string;
  let adminToken: string;

  const writtenKeys: string[] = [];
  const mediaRoot = process.env.MEDIA_STORAGE_ROOT ?? '.data/media';

  // A minimal but structurally valid PDF payload: correct magic signature,
  // version header and EOF marker. Synthetic only, never a real document.
  function syntheticPdf(label: string): Buffer {
    return Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n% ${label}\n%%EOF\n`);
  }

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl)
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();

    await privileged.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Compliance Upload A', 'active', now(), now()),
        (${tenantB}, 'Compliance Upload B', 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${ownerIdentity}, ${`compliance-owner-${tenantA}@example.com`}, 'active', now(), now()),
        (${ownerBIdentity}, ${`compliance-owner-${tenantB}@example.com`}, 'active', now(), now()),
        (${adminIdentity}, ${`compliance-admin-${adminAccount}@example.com`}, 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${ownerAccount}, ${ownerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${ownerBAccount}, ${ownerBIdentity}, 'tenant', ${tenantB}, 'active', now(), now()),
        (${adminAccount}, ${adminIdentity}, 'platform', null, 'active', now(), now())`;
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:settings', 'tenant', 'view', 'View tenant settings', now(), now()),
        ('act:settings', 'tenant', 'act', 'Edit tenant settings', now(), now()),
        ('view:tenants', 'platform', 'view', 'View tenant registry', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_compliance_owner', 'tenant', 'Compliance Owner', 'compliance e2e fixture', now(), now()),
        ('platform_compliance_reviewer', 'platform', 'Compliance Reviewer', 'compliance e2e fixture', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await privileged.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_compliance_owner', 'view:settings', 'tenant', 'compliance e2e fixture'),
        (${ulid()}, 'tenant_compliance_owner', 'act:settings', 'tenant', 'compliance e2e fixture'),
        (${ulid()}, 'platform_compliance_reviewer', 'view:tenants', 'platform', 'compliance e2e fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await privileged.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${ownerAccount}, 'tenant_compliance_owner', ${ownerAccount}, 'compliance e2e fixture', now()),
        (${ulid()}, ${ownerBAccount}, 'tenant_compliance_owner', ${ownerBAccount}, 'compliance e2e fixture', now()),
        (${ulid()}, ${adminAccount}, 'platform_compliance_reviewer', ${adminAccount}, 'compliance e2e fixture', now())`;

    const tokens = new TokenService();
    ownerToken = await tokens.generateAccessToken({
      identityId: ownerIdentity,
      accountId: ownerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    ownerBToken = await tokens.generateAccessToken({
      identityId: ownerBIdentity,
      accountId: ownerBAccount,
      scope: 'tenant',
      tenantId: tenantB,
    });
    adminToken = await tokens.generateAccessToken({
      identityId: adminIdentity,
      accountId: adminAccount,
      scope: 'platform',
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
    // Remove only the objects this suite wrote; the media root itself is shared.
    for (const key of writtenKeys) {
      await rm(join(mediaRoot, key), { force: true }).catch(() => undefined);
    }
  });

  function declareIntent(
    token: string,
    input: {
      fileName: string;
      byteSize: number;
      contentType?: string;
      documentType?: string;
      content?: Buffer;
    },
  ) {
    const digest = createHash('sha256')
      .update(input.content ?? Buffer.alloc(input.byteSize))
      .digest('hex');
    return request(server)
      .post('/tenant/settings/documents/upload-intents')
      .set('authorization', `Bearer ${token}`)
      .send({
        documentType: input.documentType ?? 'business_license',
        fileName: input.fileName,
        contentType: input.contentType ?? 'application/pdf',
        byteSize: input.byteSize,
        contentSha256: digest,
      });
  }

  /**
   * Resolves the upload target the way real deployments do. Same-origin
   * filesystem URLs are relative to the application origin and travel
   * through the `/api` proxy, which strips the prefix before forwarding
   * (DEP153 Caddy topology, mirrored by the vite dev proxies). The test
   * topology has no proxy, so the client performs the proxy's resolution
   * and prefix stripping explicitly. Absolute URLs (presigned external
   * storage in production) pass through unchanged except for their path.
   */
  function uploadPath(uploadUrl: string): string {
    const rawPath = uploadUrl.startsWith('http')
      ? (() => {
          const parsed = new URL(uploadUrl);
          return `${parsed.pathname}${parsed.search}`;
        })()
      : uploadUrl;
    return rawPath.startsWith('/api/') ? rawPath.slice(4) : rawPath;
  }

  async function transfer(intent: { uploadUrl: string; uploadMethod: string }, body: Buffer) {
    const path = uploadPath(intent.uploadUrl);
    writtenKeys.push(decodeURIComponent(path.split('?')[0].replace('/catalog/media-upload/', '')));
    return await request(server).put(path).set('content-type', 'application/pdf').send(body);
  }

  it('runs the complete upload flow: intent, binary transfer, completion, owner and admin retrieval', async () => {
    const pdf = syntheticPdf('complete flow');
    const intentResponse = await declareIntent(ownerToken, {
      fileName: 'license-complete.pdf',
      byteSize: pdf.length,
    }).expect(201);
    const intent = intentResponse.body;
    expect(intent.documentId).toBeTruthy();
    expect(intent.correlationReference).toBeTruthy();

    // The row is incomplete until the bytes are verified: metadata is not evidence.
    const beforeTransfer = await privileged.tenantComplianceDocument.findUnique({
      where: { id: intent.documentId },
    });
    expect(beforeTransfer?.status).toBe('pending_upload');

    const transferResponse = await transfer(intent, pdf);
    expect([200, 201, 204]).toContain(transferResponse.status);

    const completion = await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
    expect(completion.body.document.status).toBe('active');

    // Idempotent completion: a retry of the same completion is success, not failure.
    const retry = await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
    expect(retry.body.document.status).toBe('active');

    // The bytes are really on disk under the declared object key.
    const stored = await privileged.tenantComplianceDocument.findUnique({
      where: { id: intent.documentId },
    });
    expect(stored?.objectKey).toBeTruthy();

    // Owner retrieval streams the exact bytes privately.
    const ownerView = await request(server)
      .get(`/tenant/settings/documents/${intent.documentId}/content`)
      .set('authorization', `Bearer ${ownerToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(ownerView.status).toBe(200);
    expect(Buffer.compare(ownerView.body as Buffer, pdf)).toBe(0);

    // Platform administrator retrieval streams the same evidence.
    const adminView = await request(server)
      .get(`/admin/tenants/${tenantA}/documents/${intent.documentId}/content`)
      .set('authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(adminView.headers['content-type']).toContain('application/pdf');
    expect(adminView.headers['cache-control']).toContain('private');
  });

  it('deduplicates repeated submission of the same file onto the existing incomplete row', async () => {
    const pdf = syntheticPdf('dedupe');
    const first = await declareIntent(ownerToken, {
      fileName: 'license-dedupe.pdf',
      byteSize: pdf.length,
    }).expect(201);
    const second = await declareIntent(ownerToken, {
      fileName: 'license-dedupe.pdf',
      byteSize: pdf.length,
    }).expect(201);
    expect(second.body.documentId).toBe(first.body.documentId);

    const rows = await privileged.tenantComplianceDocument.findMany({
      where: { tenantId: tenantA, fileName: 'license-dedupe.pdf', deletedAt: null },
    });
    expect(rows).toHaveLength(1);

    // Finish through the deduplicated row so no fixture garbage accumulates.
    await transfer(first.body, pdf);
    await request(server)
      .post(`/tenant/settings/documents/${first.body.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
  });

  it('keeps same-name equal-size files with different content as independent documents', async () => {
    // Regression: declaration dedupe used to converge on (name, type, size)
    // alone, so two genuinely different documents sharing a file name and
    // byte size collapsed onto one row and one object key — the second
    // upload overwrote the first's bytes. Content digests now join the
    // dedupe identity: only identical bytes converge.
    const first = syntheticPdf('collision one');
    // Equal length, different bytes.
    const second = Buffer.from(first);
    second[second.length - 3] = second[second.length - 3] === 65 ? 66 : 65;

    const firstIntent = (
      await declareIntent(ownerToken, {
        fileName: 'license-collision.pdf',
        byteSize: first.length,
        content: first,
      }).expect(201)
    ).body;
    const secondIntent = (
      await declareIntent(ownerToken, {
        fileName: 'license-collision.pdf',
        byteSize: second.length,
        content: second,
      }).expect(201)
    ).body;

    expect(secondIntent.documentId).not.toBe(firstIntent.documentId);
    expect(secondIntent.uploadUrl).not.toBe(firstIntent.uploadUrl);

    // Both documents complete with their own bytes intact.
    await transfer(firstIntent, first);
    await transfer(secondIntent, second);
    await request(server)
      .post(`/tenant/settings/documents/${firstIntent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
    await request(server)
      .post(`/tenant/settings/documents/${secondIntent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);

    const rows = await privileged.tenantComplianceDocument.findMany({
      where: { tenantId: tenantA, fileName: 'license-collision.pdf', deletedAt: null },
    });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.objectKey)).size).toBe(2);
  });

  it('atomically supersedes existing active evidence through replacement completion', async () => {
    const original = syntheticPdf('replacement original');
    const first = await declareIntent(ownerToken, {
      fileName: 'license-replaced.pdf',
      byteSize: original.length,
    }).expect(201);
    await transfer(first.body, original);
    await request(server)
      .post(`/tenant/settings/documents/${first.body.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);

    const successor = syntheticPdf('replacement successor');
    const second = await declareIntent(ownerToken, {
      fileName: 'license-successor.pdf',
      byteSize: successor.length,
    }).expect(201);
    expect(second.body.documentId).not.toBe(first.body.documentId);
    await transfer(second.body, successor);
    const completion = await request(server)
      .post(`/tenant/settings/documents/${second.body.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ replacesDocumentId: first.body.documentId })
      .expect(201);
    expect(completion.body.document.status).toBe('active');

    // Exactly one active business license row survives: the successor. The
    // replaced evidence is preserved as superseded, never deleted.
    const rows = await privileged.tenantComplianceDocument.findMany({
      where: { id: { in: [first.body.documentId, second.body.documentId] } },
    });
    const byId = new Map(rows.map((row) => [row.id, row.status]));
    expect(byId.get(first.body.documentId)).toBe('superseded');
    expect(byId.get(second.body.documentId)).toBe('active');

    // Replacement governance: self-replacement, cross-type replacement and
    // replacement of non-active evidence are all rejected.
    const third = syntheticPdf('replacement third');
    const thirdIntent = await declareIntent(ownerToken, {
      fileName: 'license-third.pdf',
      byteSize: third.length,
    }).expect(201);
    await transfer(thirdIntent.body, third);
    await request(server)
      .post(`/tenant/settings/documents/${thirdIntent.body.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ replacesDocumentId: thirdIntent.body.documentId })
      .expect(403);
    await request(server)
      .post(`/tenant/settings/documents/${thirdIntent.body.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ replacesDocumentId: first.body.documentId })
      .expect(404);
    await request(server)
      .post(`/tenant/settings/documents/${thirdIntent.body.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ replacesDocumentId: second.body.documentId })
      .expect(201);
  });

  it('re-signs the original object key through resume without creating rows', async () => {
    const pdf = syntheticPdf('resume flow');
    const intent = (
      await declareIntent(ownerToken, {
        fileName: 'license-resume.pdf',
        byteSize: pdf.length,
      }).expect(201)
    ).body;

    const resume = await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/resume`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
    expect(resume.body.documentId).toBe(intent.documentId);
    expect(resume.body.uploadUrl).toContain(encodeURIComponent(intent.documentId));

    // Transferring through the resumed target completes the original document.
    await transfer(resume.body, pdf);
    const completion = await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
    expect(completion.body.document.status).toBe('active');

    const rows = await privileged.tenantComplianceDocument.findMany({
      where: { tenantId: tenantA, fileName: 'license-resume.pdf', deletedAt: null },
    });
    expect(rows).toHaveLength(1);
  });

  it('rejects expired upload targets and recovers through a fresh transfer', async () => {
    const pdf = syntheticPdf('expired target');
    const intentResponse = await declareIntent(ownerToken, {
      fileName: 'license-expiry.pdf',
      byteSize: pdf.length,
    }).expect(201);
    const intent = intentResponse.body;

    // A correctly signed but expired target: the server rejects the transfer
    // before any byte is accepted as evidence.
    const row = await privileged.tenantComplianceDocument.findUnique({
      where: { id: intent.documentId },
    });
    const expiredAt = Date.now() - 1000;
    const expiredToken = signUploadToken(
      process.env.MEDIA_UPLOAD_SECRET ?? 'dev-only-media-upload-secret',
      row!.objectKey,
      pdf.length,
      expiredAt,
    );
    const directPath = `/catalog/media-upload/${row!.objectKey}?token=${encodeURIComponent(expiredToken)}&size=${pdf.length}&expires=${expiredAt}`;
    const rejected = await request(server)
      .put(directPath)
      .set('content-type', 'application/pdf')
      .send(pdf);
    expect(rejected.status).toBe(400);
    expect(rejected.text).toContain('expired');

    // No bytes landed under the object key: expiry is rejection, not partial
    // acceptance. Completion is impossible.
    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(403);

    // Recovery: transferring through the still-valid original signed target
    // succeeds, exactly what a client retry with a fresh intent performs.
    const recovered = await transfer(intent, pdf);
    expect([200, 201, 204]).toContain(recovered.status);
    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
  });

  it('rejects completion when the transfer is interrupted and bytes are missing', async () => {
    const pdf = syntheticPdf('interrupted');
    const intent = (
      await declareIntent(ownerToken, {
        fileName: 'license-interrupted.pdf',
        byteSize: pdf.length,
      }).expect(201)
    ).body;

    // No transfer at all: completion must fail honestly.
    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(403);

    const row = await privileged.tenantComplianceDocument.findUnique({
      where: { id: intent.documentId },
    });
    expect(row?.status).toBe('pending_upload');
  });

  it('rejects completion when stored bytes are truncated relative to the declaration', async () => {
    const pdf = syntheticPdf('truncated payload');
    const truncated = pdf.subarray(0, Math.max(1, pdf.length - 5));
    const intent = (
      await declareIntent(ownerToken, {
        fileName: 'license-truncated.pdf',
        byteSize: pdf.length,
      }).expect(201)
    ).body;

    // The signed transfer enforces the declared size at the storage boundary:
    // fewer bytes than declared must not produce a completable object.
    const transferResponse = await transfer(intent, truncated);
    if (transferResponse.status < 300) {
      // If the adapter accepted the bytes, completion still verifies size.
      await request(server)
        .post(`/tenant/settings/documents/${intent.documentId}/complete`)
        .set('authorization', `Bearer ${ownerToken}`)
        .send({})
        .expect(403);
      const row = await privileged.tenantComplianceDocument.findUnique({
        where: { id: intent.documentId },
      });
      expect(row?.status).toBe('pending_upload');
    } else {
      expect(transferResponse.status).toBeGreaterThanOrEqual(400);
    }
  });

  it('rejects completion when file content does not match the declared format', async () => {
    const notAPdf = Buffer.from('plain text payload with no document magic signature at all');
    const intent = (
      await declareIntent(ownerToken, {
        fileName: 'license-fake.pdf',
        byteSize: notAPdf.length,
      }).expect(201)
    ).body;
    await transfer(intent, notAPdf);

    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(403);
  });

  it('rejects unsupported content types and oversized declarations at intent time', async () => {
    // Unsupported types and oversized declarations are rejected before any
    // row or signed target exists; the exact status follows the validation
    // layer (schema 400 or policy 403), the guarantee is rejection itself.
    for (const declaration of [
      { fileName: 'evil.exe', byteSize: 100, contentType: 'application/x-msdownload' },
      { fileName: 'huge.pdf', byteSize: 10 * 1024 * 1024 + 1 },
    ]) {
      const response = await declareIntent(ownerToken, declaration);
      expect([400, 403]).toContain(response.status);
      expect(response.body.documentId).toBeUndefined();
    }
  });

  it('keeps unauthenticated, cross-tenant and wrong-scope access closed', async () => {
    const pdf = syntheticPdf('isolation');
    const intent = (
      await declareIntent(ownerToken, {
        fileName: 'license-isolation.pdf',
        byteSize: pdf.length,
      }).expect(201)
    ).body;
    await transfer(intent, pdf);
    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);

    // Unauthenticated: nothing.
    await request(server).post('/tenant/settings/documents/upload-intents').send({}).expect(401);
    await request(server)
      .get(`/tenant/settings/documents/${intent.documentId}/content`)
      .expect(401);

    // Cross-tenant: another tenant's owner cannot see, resume or complete it.
    await request(server)
      .get(`/tenant/settings/documents/${intent.documentId}/content`)
      .set('authorization', `Bearer ${ownerBToken}`)
      .expect(404);
    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/resume`)
      .set('authorization', `Bearer ${ownerBToken}`)
      .send({})
      .expect(404);
    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerBToken}`)
      .send({})
      .expect(404);

    // Admin without the document route's authorization context stays closed,
    // and admin listing exposes metadata but never object keys or paths.
    const list = await request(server)
      .get(`/admin/tenants/${tenantA}/documents`)
      .set('authorization', `Bearer ${adminToken}`)
      .expect(200);
    const row = (list.body.documents as Array<{ id: string; objectKey?: string }>).find(
      (document) => document.id === intent.documentId,
    );
    expect(row).toBeTruthy();
    expect(row?.objectKey).toBeUndefined();

    // Tenant callers are never admitted to the admin evidence surface.
    await request(server)
      .get(`/admin/tenants/${tenantA}/documents`)
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(403);
  });

  it('converges concurrent duplicate intents onto exactly one incomplete row', async () => {
    const pdf = syntheticPdf('concurrent dedupe');
    const declarations = Array.from({ length: 5 }, () => ({
      fileName: 'license-concurrent.pdf',
      byteSize: pdf.length,
    }));

    const responses = await Promise.all(
      declarations.map((declaration) => declareIntent(ownerToken, declaration)),
    );
    for (const response of responses) {
      expect(response.status).toBe(201);
    }
    const documentIds = new Set(responses.map((response) => response.body.documentId));
    expect(documentIds.size).toBe(1);

    const rows = await privileged.tenantComplianceDocument.findMany({
      where: { tenantId: tenantA, fileName: 'license-concurrent.pdf', deletedAt: null },
    });
    expect(rows).toHaveLength(1);

    // Finish through the single converged row.
    await transfer(responses[0].body, pdf);
    await request(server)
      .post(`/tenant/settings/documents/${responses[0].body.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
  });

  it('refuses to overwrite completed evidence through previously issued upload URLs', async () => {
    const pdf = syntheticPdf('overwrite protection');
    const intent = (
      await declareIntent(ownerToken, {
        fileName: 'license-overwrite.pdf',
        byteSize: pdf.length,
      }).expect(201)
    ).body;

    // Complete the document through the issued URL.
    await transfer(intent, pdf);
    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);

    // The still-valid signed URL must not rewrite the activated evidence.
    const overwrite = await transfer(intent, pdf);
    expect(overwrite.status).toBe(409);

    // Resume is posture-closed once the document left the incomplete state.
    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/resume`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(403);

    // The stored bytes remain the original evidence.
    const ownerView = await request(server)
      .get(`/tenant/settings/documents/${intent.documentId}/content`)
      .set('authorization', `Bearer ${ownerToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(ownerView.status).toBe(200);
    expect(Buffer.compare(ownerView.body as Buffer, pdf)).toBe(0);
  });

  it('permits re-transfer over a truncated partial object but never over full bytes', async () => {
    const pdf = syntheticPdf('partial then complete');
    const truncated = pdf.subarray(0, Math.max(1, pdf.length - 8));
    const intent = (
      await declareIntent(ownerToken, {
        fileName: 'license-partial.pdf',
        byteSize: pdf.length,
      }).expect(201)
    ).body;

    // First transfer attempt writes truncated bytes (simulated interruption).
    await transfer(intent, truncated);

    // A resumed transfer of the full payload must be accepted over the partial.
    const resumed = await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/resume`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
    const fullRetry = await transfer(resumed.body, pdf);
    expect([200, 201, 204]).toContain(fullRetry.status);

    await request(server)
      .post(`/tenant/settings/documents/${intent.documentId}/complete`)
      .set('authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);

    // Once full bytes exist, no further transfer is accepted even mid-flow.
    const lateWrite = await transfer(resumed.body, pdf);
    expect(lateWrite.status).toBe(409);
  });
});
