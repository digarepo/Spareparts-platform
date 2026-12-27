import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { rm } from 'fs/promises';
import { join } from 'path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { createHash } from 'crypto';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

/**
 * Merchant brand logo end-to-end boundary.
 *
 * @remarks Exercises the governed logo lifecycle against the real filesystem
 * media adapter and the restricted runtime role: intent, binary transfer,
 * magic-byte validated completion, atomic replacement, removal, tenant
 * isolation, and the permission boundary. The logo reuses the shared media
 * asset pipeline, so this suite is the regression boundary for the singleton
 * brand-reference semantics layered on top of it.
 */
describe('Merchant logo E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const ownerIdentity = ulid();
  const ownerAccount = ulid();
  const ownerBIdentity = ulid();
  const ownerBAccount = ulid();
  const viewerIdentity = ulid();
  const viewerAccount = ulid();
  let ownerToken: string;
  let ownerBToken: string;
  let viewerToken: string;

  const writtenKeys: string[] = [];
  const mediaRoot = process.env.MEDIA_STORAGE_ROOT ?? '.data/media';

  // Minimal synthetic payloads with correct magic signatures. These are
  // format-consistency fixtures, never real images.
  function syntheticPng(label: string): Buffer {
    const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return Buffer.concat([magic, Buffer.from(`synthetic-logo-${label}`)]);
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
        (${tenantA}, 'Logo Tenant A', 'active', now(), now()),
        (${tenantB}, 'Logo Tenant B', 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${ownerIdentity}, ${`logo-owner-${tenantA}@example.com`}, 'active', now(), now()),
        (${ownerBIdentity}, ${`logo-owner-${tenantB}@example.com`}, 'active', now(), now()),
        (${viewerIdentity}, ${`logo-viewer-${tenantA}@example.com`}, 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${ownerAccount}, ${ownerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${ownerBAccount}, ${ownerBIdentity}, 'tenant', ${tenantB}, 'active', now(), now()),
        (${viewerAccount}, ${viewerIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:settings', 'tenant', 'view', 'View tenant settings', now(), now()),
        ('act:settings', 'tenant', 'act', 'Edit tenant settings', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_logo_owner', 'tenant', 'Logo Owner', 'logo e2e fixture', now(), now()),
        ('tenant_logo_viewer', 'tenant', 'Logo Viewer', 'logo e2e fixture', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await privileged.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_logo_owner', 'view:settings', 'tenant', 'logo e2e fixture'),
        (${ulid()}, 'tenant_logo_owner', 'act:settings', 'tenant', 'logo e2e fixture'),
        (${ulid()}, 'tenant_logo_viewer', 'view:settings', 'tenant', 'logo e2e fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await privileged.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${ownerAccount}, 'tenant_logo_owner', ${ownerAccount}, 'logo e2e fixture', now()),
        (${ulid()}, ${ownerBAccount}, 'tenant_logo_owner', ${ownerBAccount}, 'logo e2e fixture', now()),
        (${ulid()}, ${viewerAccount}, 'tenant_logo_viewer', ${viewerAccount}, 'logo e2e fixture', now())`;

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
    viewerToken = await tokens.generateAccessToken({
      identityId: viewerIdentity,
      accountId: viewerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    server = app.getHttpServer();
    process.env.DATABASE_URL = originalDatabaseUrl;
  });

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
    for (const key of writtenKeys) {
      await rm(join(mediaRoot, key), { force: true }).catch(() => undefined);
    }
  });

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

  async function declareAndTransfer(
    token: string,
    label: string,
  ): Promise<{ assetId: string; correlationReference: string }> {
    const png = syntheticPng(label);
    const digest = createHash('sha256').update(png).digest('hex');
    const intentResponse = await request(server)
      .post('/tenant/settings/logo/upload-intents')
      .set('authorization', `Bearer ${token}`)
      .send({
        fileName: `${label}.png`,
        contentType: 'image/png',
        byteSize: png.length,
        contentSha256: digest,
      })
      .expect(201);
    const intent = intentResponse.body;
    const path = uploadPath(intent.uploadUrl);
    writtenKeys.push(decodeURIComponent(path.split('?')[0].replace('/catalog/media-upload/', '')));
    const transferResponse = await request(server)
      .put(path)
      .set('content-type', 'image/png')
      .send(png);
    expect([200, 201, 204]).toContain(transferResponse.status);
    return { assetId: intent.assetId, correlationReference: intent.correlationReference };
  }

  it('runs the complete lifecycle: upload, activation, replacement, removal', async () => {
    // Initial state: no logo, initials fallback posture.
    const initial = await request(server)
      .get('/tenant/settings')
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(initial.body.logoUrl).toBeNull();

    // Upload and activate the first logo.
    const first = await declareAndTransfer(ownerToken, 'first');
    const completion = await request(server)
      .post('/tenant/settings/logo/complete')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ assetId: first.assetId, reason: 'initial brand setup' })
      .expect(201);
    expect(completion.body.logoUrl).toBeTruthy();
    expect(completion.body.auditReference).toBeTruthy();

    const withLogo = await request(server)
      .get('/tenant/settings')
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(withLogo.body.logoUrl).toBe(completion.body.logoUrl);

    const firstAssetId = first.assetId;
    const firstAsset = await privileged.mediaAsset.findUnique({ where: { id: firstAssetId } });
    expect(firstAsset?.status).toBe('active');
    expect(firstAsset?.kind).toBe('logo');

    // Replacement: the second completion atomically retires the first asset.
    const second = await declareAndTransfer(ownerToken, 'second');
    const replacement = await request(server)
      .post('/tenant/settings/logo/complete')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ assetId: second.assetId, reason: 'updated brand asset' })
      .expect(201);
    expect(replacement.body.logoUrl).toBeTruthy();
    expect(replacement.body.logoUrl).not.toBe(completion.body.logoUrl);

    const retiredFirst = await privileged.mediaAsset.findUnique({ where: { id: firstAssetId } });
    expect(retiredFirst?.status).toBe('deleted');
    const activeSecond = await privileged.mediaAsset.findUnique({ where: { id: second.assetId } });
    expect(activeSecond?.status).toBe('active');
    const tenantRow = await privileged.tenant.findUnique({ where: { id: tenantA } });
    expect(tenantRow?.logoMediaAssetId).toBe(second.assetId);

    // Audit evidence exists for both mutations.
    const auditRows = await privileged.tenantSettingsAudit.findMany({
      where: { tenantId: tenantA, intent: 'tenant_logo_update' },
      orderBy: { createdAt: 'asc' },
    });
    expect(auditRows.length).toBeGreaterThanOrEqual(2);

    // Removal restores the fallback posture.
    const removal = await request(server)
      .delete('/tenant/settings/logo')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'retiring the brand mark' })
      .expect(200);
    expect(removal.body.logoUrl).toBeNull();

    const afterRemoval = await request(server)
      .get('/tenant/settings')
      .set('authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(afterRemoval.body.logoUrl).toBeNull();
    const clearedTenant = await privileged.tenant.findUnique({ where: { id: tenantA } });
    expect(clearedTenant?.logoMediaAssetId).toBeNull();
  });

  it('rejects unsupported content types and oversize declarations', async () => {
    const digest = createHash('sha256').update(Buffer.alloc(16)).digest('hex');
    await request(server)
      .post('/tenant/settings/logo/upload-intents')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        fileName: 'vector.svg',
        contentType: 'image/svg+xml',
        byteSize: 16,
        contentSha256: digest,
      })
      .expect(400);
    await request(server)
      .post('/tenant/settings/logo/upload-intents')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        fileName: 'huge.png',
        contentType: 'image/png',
        byteSize: 3 * 1024 * 1024,
        contentSha256: digest,
      })
      .expect(400);
  });

  it('rejects completion when the stored bytes do not match the declared format', async () => {
    // Declare a PNG but transfer PDF bytes: the magic-byte boundary must refuse.
    const wrongBytes = Buffer.from('%PDF-1.4 not an image');
    const digest = createHash('sha256').update(wrongBytes).digest('hex');
    const intentResponse = await request(server)
      .post('/tenant/settings/logo/upload-intents')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({
        fileName: 'forged.png',
        contentType: 'image/png',
        byteSize: wrongBytes.length,
        contentSha256: digest,
      })
      .expect(201);
    const intent = intentResponse.body;
    const path = uploadPath(intent.uploadUrl);
    writtenKeys.push(decodeURIComponent(path.split('?')[0].replace('/catalog/media-upload/', '')));
    await request(server).put(path).set('content-type', 'image/png').send(wrongBytes);

    await request(server)
      .post('/tenant/settings/logo/complete')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ assetId: intent.assetId, reason: 'format probe' })
      .expect(403);
  });

  it('enforces tenant isolation and the act permission boundary', async () => {
    // Tenant B cannot complete tenant A's asset.
    const probe = await declareAndTransfer(ownerToken, 'isolation');
    await request(server)
      .post('/tenant/settings/logo/complete')
      .set('authorization', `Bearer ${ownerBToken}`)
      .send({ assetId: probe.assetId, reason: 'cross-tenant probe' })
      .expect(404);

    // The viewer (view-only) cannot declare, complete, or remove.
    const digest = createHash('sha256').update(Buffer.alloc(8)).digest('hex');
    await request(server)
      .post('/tenant/settings/logo/upload-intents')
      .set('authorization', `Bearer ${viewerToken}`)
      .send({ fileName: 'x.png', contentType: 'image/png', byteSize: 8, contentSha256: digest })
      .expect(403);
    await request(server)
      .post('/tenant/settings/logo/complete')
      .set('authorization', `Bearer ${viewerToken}`)
      .send({ assetId: probe.assetId, reason: 'viewer probe' })
      .expect(403);
    await request(server)
      .delete('/tenant/settings/logo')
      .set('authorization', `Bearer ${viewerToken}`)
      .send({ reason: 'viewer probe' })
      .expect(403);

    // Tenant B's own logo lifecycle is independent of tenant A's state.
    const tenantBUpload = await declareAndTransfer(ownerBToken, 'tenant-b');
    const completionB = await request(server)
      .post('/tenant/settings/logo/complete')
      .set('authorization', `Bearer ${ownerBToken}`)
      .send({ assetId: tenantBUpload.assetId, reason: 'tenant b setup' })
      .expect(201);
    expect(completionB.body.logoUrl).toBeTruthy();
  });

  it('repeats completion idempotently without duplicate audit rows', async () => {
    const upload = await declareAndTransfer(ownerToken, 'idempotent');
    const first = await request(server)
      .post('/tenant/settings/logo/complete')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ assetId: upload.assetId, reason: 'activate for replay test' })
      .expect(201);
    expect(first.body.auditReference).toBeTruthy();

    const replay = await request(server)
      .post('/tenant/settings/logo/complete')
      .set('authorization', `Bearer ${ownerToken}`)
      .send({ assetId: upload.assetId, reason: 'accidental retry' })
      .expect(201);
    expect(replay.body.logoUrl).toBe(first.body.logoUrl);
    // Pure replays mutate nothing and therefore write no new audit evidence.
    expect(replay.body.auditReference).toBeNull();
  });
});
