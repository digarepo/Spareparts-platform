#!/usr/bin/env node
// Production-shaped product-media acceptance orchestrator (ACC-001).
//
// Builds local production images (never publishes them), starts the DEP153
// reverse-proxy topology with disposable project-scoped infrastructure,
// provisions schema/RLS/reference data exactly like the deployment runbook,
// seeds explicit media fixtures, and verifies the result in real Chromium.
//
// Usage:
//   node tooling/verify-production-media.mjs
//   node tooling/verify-production-media.mjs --skip-build   # reuse current-sha images

import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { ulid } from 'ulid';

const root = process.cwd();
const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const keepStack = args.includes('--keep');
const sha = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).trim();
const manifestPath = join(root, `image-manifest-${sha}.json`);
const priorManifest = existsSync(manifestPath) ? readFileSync(manifestPath) : null;

function secret() {
  return randomBytes(32).toString('hex');
}

function run(command, commandArgs, options = {}) {
  const { cwd = root, input, env = {}, allowFailure = false } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd,
      env: { ...process.env, ...env },
      stdio: [input !== undefined ? 'pipe' : 'inherit', 'inherit', 'inherit'],
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 || allowFailure) resolve(code ?? 1);
      else reject(new Error(`${command} exited with status ${code}`));
    });
    if (input !== undefined && child.stdin) {
      child.stdin.write(input);
      child.stdin.end();
    }
  });
}

function capture(command, commandArgs, options = {}) {
  const { cwd = root, env = {}, allowFailure = false } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 || allowFailure) resolve(stdout.trim());
      else reject(new Error(`${command} exited with status ${code}: ${stderr.trim()}`));
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// Synthetic 16x16 one-frame VP9-in-MP4 fixture generated without external
// input (FFmpeg lavfi color source). SHA-256:
// af5eeff8d624378f43cea29b8ef33649fbcfa4fd9e8600674a206d9c12620fda
const VP9_MP4_BYTES = Buffer.from(
  'AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAAv5tb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAD6AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACKXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAEAAAABAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAA+gAAAAAAAEAAAAAAaFtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAEAAAABAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAFMbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABDHN0YmwAAACoc3RzZAAAAAAAAAABAAAAmHZwMDkAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAEAAQAEgAAABIAAAAAAAAAAEXTGF2YzYzLjEuMTAxIGxpYnZweC12cDkAAAAAAAAAAAAY//8AAAAUdnBjQwEAAAAACoICAgIAAAAAAApmaWVsAQAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAABUAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAAQAAQAAAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAEAAAABAAAAFHN0c3oAAAAAAAAAKgAAAAEAAAAUc3RjbwAAAAAAAAABAAADKgAAAGF1ZHRhAAAAWW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALGlsc3QAAAAkqXRvbwAAABxkYXRhAAAAAQAAAABMYXZmNjMuMS4xMDEAAAAIZnJlZQAAADJtZGF0gkmDQgAA8AD2ADgkHBgAAAAgAAAQv///5zlAGP////2yMBw////jFQAA',
  'base64',
);
const COMPLIANCE_PDF_BYTES = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n',
  'utf8',
);

async function main() {
  if (!skipBuild) {
    await run('node', ['tooling/build-images.mjs', '--only', 'api,storefront,merchant-dashboard']);
  }

  const project = `spmedia${Date.now().toString(36)}`;
  // Docker on macOS cannot reliably bind-mount individual files below the
  // per-user /var/folders temporary directory. Keep the ephemeral compose
  // workspace under the repository (and therefore under Docker's shared /Users
  // tree) while still deleting it after each disposable run.
  const cacheRoot = join(root, 'node_modules', '.cache', 'production-media-acceptance');
  mkdirSync(cacheRoot, { recursive: true });
  const work = mkdtempSync(join(cacheRoot, `${project}-`));
  const composePath = join(work, 'docker-compose.deploy.yml');
  const caddyPath = join(work, 'Caddyfile');
  const envPath = join(work, '.env');
  const apiEnvPath = join(work, 'api.env');
  copyFileSync(join(root, 'deploy/docker-compose.deploy.yml'), composePath);
  copyFileSync(join(root, 'deploy/Caddyfile'), caddyPath);

  const postgresUser = 'spareparts';
  const postgresPassword = secret();
  const postgresDb = 'spareparts_production_acceptance';
  const appDbPassword = secret();
  const httpsPort = '18443';
  const httpPort = '18080';
  const storefrontHost = 'shop.diga.lan';
  const apiHost = 'api.diga.lan';

  writeFileSync(
    envPath,
    [
      `API_HOST=${apiHost}`,
      `STOREFRONT_HOST=${storefrontHost}`,
      'MERCHANT_HOST=merchant.diga.lan',
      'ADMIN_HOST=admin.diga.lan',
      'TLS_EMAIL=',
      'BIND_ADDRESS=127.0.0.1',
      `HTTP_PORT=${httpPort}`,
      `HTTPS_PORT=${httpsPort}`,
      `API_IMAGE=spareparts-api:${sha}`,
      `STOREFRONT_IMAGE=spareparts-storefront:${sha}`,
      `MERCHANT_IMAGE=spareparts-merchant-dashboard:${sha}`,
      `ADMIN_IMAGE=spareparts-platform-admin:${sha}`,
      `POSTGRES_USER=${postgresUser}`,
      `POSTGRES_PASSWORD=${postgresPassword}`,
      `POSTGRES_DB=${postgresDb}`,
      'APP_DB_USER=spareparts_app_login',
      `APP_DB_PASSWORD=${appDbPassword}`,
      'SEARCH_PROVIDER=postgres',
      'API_MEMORY_LIMIT=768M',
      'DB_MEMORY_LIMIT=1G',
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  writeFileSync(
    apiEnvPath,
    [
      'NODE_ENV=production',
      'PORT=3000',
      `JWT_ACCESS_SECRET=${secret()}`,
      `JWT_REFRESH_SECRET=${secret()}`,
      `CORS_ORIGINS=https://${storefrontHost}:${httpsPort},https://merchant.diga.lan:${httpsPort},https://admin.diga.lan:${httpsPort}`,
      `MERCHANT_DASHBOARD_URL=https://merchant.diga.lan:${httpsPort}`,
      `PLATFORM_ADMIN_URL=https://admin.diga.lan:${httpsPort}`,
      `STOREFRONT_URL=https://${storefrontHost}:${httpsPort}`,
      'MAIL_PROVIDER=log',
      'MAIL_FROM=no-reply@diga.lan',
      'MEDIA_STORAGE_PROVIDER=filesystem',
      `MEDIA_UPLOAD_SECRET=${secret()}`,
      `API_PUBLIC_URL=https://${apiHost}:${httpsPort}`,
      'PAYMENT_PROVIDER_DRIVER=disabled',
      '',
    ].join('\n'),
    { mode: 0o600 },
  );

  const composeBase = [
    'compose',
    '--env-file',
    envPath,
    '-f',
    composePath,
    '--project-name',
    project,
  ];
  const compose = (composeArgs, options = {}) =>
    run('docker', [...composeBase, ...composeArgs], { cwd: work, ...options });
  const composeOutput = (composeArgs, options = {}) =>
    capture('docker', [...composeBase, ...composeArgs], { cwd: work, ...options });

  const provisioningUrl = `postgresql://${postgresUser}:${postgresPassword}@db:5432/${postgresDb}`;
  const provisioningEnv = {
    DATABASE_URL: provisioningUrl,
    APP_DB_PASSWORD: appDbPassword,
  };
  const runProvision = (sqlOrShell) =>
    compose(
      [
        'run',
        '--rm',
        '--no-deps',
        '-T',
        '--entrypoint',
        'sh',
        '-e',
        'DATABASE_URL',
        '-e',
        'APP_DB_PASSWORD',
        'api',
        '-c',
        sqlOrShell,
      ],
      { env: provisioningEnv },
    );

  async function waitHealthy(service, timeoutMs = 90_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const id = (await composeOutput(['ps', '-q', service], { allowFailure: true })).trim();
      if (id) {
        const status = await capture(
          'docker',
          [
            'inspect',
            '--format',
            '{{if .State.Health}}{{.State.Health.Status}}{{else}}running{{end}}',
            id,
          ],
          { allowFailure: true },
        );
        if (status === 'healthy' || status === 'running') return;
      }
      await sleep(1000);
    }
    throw new Error(`${service} did not become healthy in time`);
  }

  async function waitForEdge(host, path, timeoutMs = 90_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const status = await capture(
        'curl',
        [
          '-k',
          '-sS',
          '-o',
          '/dev/null',
          '-w',
          '%{http_code}',
          '--resolve',
          `${host}:${httpsPort}:127.0.0.1`,
          `https://${host}:${httpsPort}${path}`,
        ],
        { allowFailure: true },
      );
      if (/^(200|204|301|302|308)$/.test(status)) return;
      await sleep(1000);
    }
    throw new Error(`edge host ${host}${path} did not become ready`);
  }

  async function psql(sql) {
    await compose(
      [
        'exec',
        '-T',
        'db',
        'psql',
        '-q',
        '-U',
        postgresUser,
        '-d',
        postgresDb,
        '-v',
        'ON_ERROR_STOP=1',
      ],
      { input: sql },
    );
  }

  let stackStarted = false;
  try {
    console.log(`starting disposable production-shaped stack ${project}`);
    await compose(['up', '-d', 'db']);
    await waitHealthy('db');

    console.log('applying migrations, ordered RLS, runtime role and reference data');
    await runProvision(
      'cd /app/packages/db && node /app/node_modules/prisma/build/index.js migrate deploy',
    );
    await runProvision(
      'cd /app/packages/db && for f in rls/[0-9]*.sql; do node /app/node_modules/prisma/build/index.js db execute --config prisma.config.ts --file "$f" || exit 1; done',
    );
    await runProvision(
      "cd /app/packages/db && sed \"s|:'app_db_password'|'${APP_DB_PASSWORD}'|g\" ops/runtime-login-role.sql | node /app/node_modules/prisma/build/index.js db execute --config prisma.config.ts --stdin",
    );
    for (const file of [
      'ops/reference-data.sql',
      'ops/platform-staff-roles.sql',
      'ops/tenant-staff-roles.sql',
    ]) {
      await runProvision(
        `cd /app/packages/db && node /app/node_modules/prisma/build/index.js db execute --config prisma.config.ts --file ${file}`,
      );
    }

    await compose(['up', '-d', 'redis', 'api', 'storefront', 'merchant-dashboard', 'caddy']);
    stackStarted = true;
    await waitHealthy('api');
    await waitHealthy('storefront');
    await waitForEdge(apiHost, '/health/ready');
    await waitForEdge(storefrontHost, '/');
    await waitForEdge('merchant.diga.lan', '/');

    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    const imageAssetId = ulid();
    const videoAssetId = ulid();
    const complianceDocumentId = ulid();
    const imageKey = `tenant/${tenantId}/${imageAssetId}`;
    const videoKey = `tenant/${tenantId}/${videoAssetId}`;
    const complianceKey = `tenant/${tenantId}/compliance/${complianceDocumentId}`;

    console.log('seeding explicit media and privacy fixtures');
    await psql(
      [
        `INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES ('${tenantId}', 'Production Media Tenant', 'active', now(), now());`,
        `INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES ('${productId}', '${tenantId}', 'production-media-${productId.toLowerCase()}', 'Production Media Product', 'published', 'production acceptance fixture', now(), now());`,
        `INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, attributes, "createdAt", "updatedAt") VALUES ('${variantId}', '${productId}', '${tenantId}', 'production-media-${variantId.toLowerCase()}', 'Production Variant', '{"price":"1250.00","stock":"15"}'::jsonb, now(), now());`,
        `INSERT INTO "media_assets" (id, tenant_id, kind, status, content_type, byte_size, object_key, alt_text, created_by, created_at, updated_at, deleted_at) VALUES ('${imageAssetId}', '${tenantId}', 'image', 'active', 'image/png', ${PNG_BYTES.length}, '${imageKey}', 'production gallery alt', '${tenantId}', now(), now(), null);`,
        `INSERT INTO "media_assets" (id, tenant_id, kind, status, content_type, byte_size, object_key, alt_text, created_by, created_at, updated_at, deleted_at) VALUES ('${videoAssetId}', '${tenantId}', 'video', 'active', 'video/mp4', ${VP9_MP4_BYTES.length}, '${videoKey}', null, '${tenantId}', now(), now(), null);`,
        `INSERT INTO "product_media" (id, tenant_id, product_id, media_asset_id, position, alt_text, created_at, updated_at) VALUES ('${ulid()}', '${tenantId}', '${productId}', '${imageAssetId}', 0, 'production gallery alt', now(), now());`,
        `INSERT INTO "product_media" (id, tenant_id, product_id, media_asset_id, position, alt_text, created_at, updated_at) VALUES ('${ulid()}', '${tenantId}', '${productId}', '${videoAssetId}', 1, null, now(), now());`,
        `INSERT INTO "tenant_compliance_documents" (id, tenant_id, document_type, status, file_name, content_type, byte_size, object_key, uploaded_by, created_at, updated_at, deleted_at) VALUES ('${complianceDocumentId}', '${tenantId}', 'business_license', 'active', 'license.pdf', 'application/pdf', ${COMPLIANCE_PDF_BYTES.length}, '${complianceKey}', '${tenantId}', now(), now(), null);`,
        '',
      ].join('\n'),
    );

    console.log('provisioning merchant staff account for production upload acceptance');
    const merchantEmail = 'owner@media-acceptance.test';
    const merchantPassword = `Pm${secret().slice(0, 18)}!`;
    const hashOutput = (
      await capture(
        'docker',
        [
          ...composeBase,
          'exec',
          '-T',
          '-e',
          `HASH_INPUT=${merchantPassword}`,
          'api',
          'node',
          '-e',
          "require('argon2').hash(process.env.HASH_INPUT).then((h) => console.log(h))",
        ],
        { cwd: work },
      )
    ).trim();
    const passwordHash = hashOutput.split(/\r?\n/).pop() ?? '';
    if (!passwordHash.startsWith('$argon2')) {
      throw new Error('argon2 hash generation inside the api container failed');
    }
    const identityId = ulid();
    const accountId = ulid();
    const uploadProductId = ulid();
    const uploadVariantId = ulid();
    await psql(
      [
        `INSERT INTO "Identity" (id, email, email_verified_at, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES ('${identityId}', '${merchantEmail}', now(), 'active', now(), now());`,
        `INSERT INTO "PasswordCredential" ("identityId", "passwordHash", algorithm, must_change, last_changed_at, "createdAt", "updatedAt") VALUES ('${identityId}', '${passwordHash}', 'argon2id', false, now(), now(), now());`,
        `INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES ('${accountId}', '${identityId}', 'tenant', '${tenantId}', 'active', now(), now());`,
        `INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedAt", "assignedBy", reason) VALUES ('${ulid()}', '${accountId}', 'tenant_owner', now(), 'production-acceptance-provisioning', 'disposable acceptance fixture');`,
        `INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES ('${uploadProductId}', '${tenantId}', 'production-upload-${uploadProductId.toLowerCase()}', 'Production Upload Product', 'published', 'production upload acceptance fixture', now(), now());`,
        `INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, attributes, "createdAt", "updatedAt") VALUES ('${uploadVariantId}', '${uploadProductId}', '${tenantId}', 'production-upload-${uploadVariantId.toLowerCase()}', 'Upload Variant', '{"price":"900.00","stock":"5"}'::jsonb, now(), now());`,
        '',
      ].join('\n'),
    );

    const mediaRoot = '/var/lib/spareparts/media';
    const mediaDirectory = `${mediaRoot}/tenant/${tenantId}`;
    await compose([
      'exec',
      '-T',
      '-u',
      'root',
      'api',
      'sh',
      '-c',
      `mkdir -p '${mediaDirectory}/compliance'`,
    ]);
    const apiContainer = (await composeOutput(['ps', '-q', 'api'])).trim();
    const fixtureDirectory = join(work, 'fixtures');
    mkdirSync(fixtureDirectory, { recursive: true });
    const pngPath = join(fixtureDirectory, 'image.png');
    const videoPath = join(fixtureDirectory, 'video.mp4');
    const compliancePath = join(fixtureDirectory, 'license.pdf');
    writeFileSync(pngPath, PNG_BYTES);
    writeFileSync(videoPath, VP9_MP4_BYTES);
    writeFileSync(compliancePath, COMPLIANCE_PDF_BYTES);
    await run('docker', ['cp', pngPath, `${apiContainer}:${mediaRoot}/${imageKey}`]);
    await run('docker', ['cp', videoPath, `${apiContainer}:${mediaRoot}/${videoKey}`]);
    await run('docker', ['cp', compliancePath, `${apiContainer}:${mediaRoot}/${complianceKey}`]);
    await compose([
      'exec',
      '-T',
      '-u',
      'root',
      'api',
      'sh',
      '-c',
      `chmod 644 '${mediaRoot}/${imageKey}' '${mediaRoot}/${videoKey}' '${mediaRoot}/${complianceKey}'`,
    ]);
    // The fixture seeding above runs as root and would otherwise leave the
    // tenant media tree root-owned, making every subsequent runtime upload
    // fail with EACCES inside the container. Restore the runtime ownership
    // contract (uid/gid 999) so the acceptance exercises the real write path.
    await compose([
      'exec',
      '-T',
      '-u',
      'root',
      'api',
      'sh',
      '-c',
      `chown -R 999:999 '${mediaRoot}/tenant'`,
    ]);

    console.log('running production Chromium acceptance');
    await run('npx', ['playwright', 'test', '--config', 'playwright.production.config.ts'], {
      env: {
        PRODUCTION_MEDIA_PRODUCT_ID: productId,
        PRODUCTION_MEDIA_IMAGE_PATH: `/api/catalog/media-files/${imageKey}`,
        PRODUCTION_MEDIA_VIDEO_PATH: `/api/catalog/media-files/${videoKey}`,
        PRODUCTION_MEDIA_COMPLIANCE_PATH: `/api/catalog/media-files/${complianceKey}`,
        PRODUCTION_MEDIA_COMPLIANCE_DOCUMENT_ID: complianceDocumentId,
        PRODUCTION_ACCEPTANCE_HTTPS_PORT: httpsPort,
        PRODUCTION_ACCEPTANCE_STOREFRONT_HOST: storefrontHost,
        PRODUCTION_ACCEPTANCE_API_HOST: apiHost,
        PRODUCTION_ACCEPTANCE_MERCHANT_HOST: 'merchant.diga.lan',
        PRODUCTION_ACCEPTANCE_EDGE_ADDRESS: '127.0.0.1',
        PRODUCTION_MERCHANT_EMAIL: merchantEmail,
        PRODUCTION_MERCHANT_PASSWORD: merchantPassword,
        PRODUCTION_MERCHANT_PRODUCT_ID: uploadProductId,
      },
    });
    console.log('production media acceptance passed');
  } finally {
    if (stackStarted || existsSync(envPath)) {
      if (keepStack) {
        console.log(`keeping stack ${project}; workspace ${work}`);
      } else {
        await compose(['down', '-v', '--remove-orphans'], { allowFailure: true });
        rmSync(work, { recursive: true, force: true });
      }
    }
    if (!skipBuild) {
      if (priorManifest) writeFileSync(manifestPath, priorManifest);
      else rmSync(manifestPath, { force: true });
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
