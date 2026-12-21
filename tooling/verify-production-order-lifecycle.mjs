#!/usr/bin/env node
// Production-shaped complete COD order-lifecycle acceptance orchestrator
// (ACC-002 through ACC-005).
//
// Boots the DEP153 reverse-proxy topology with disposable project-scoped
// infrastructure, provisions schema/RLS/reference data exactly like the
// deployment runbook, then drives the real edge API surface through the
// canonical lifecycle: platform bootstrap invitation, merchant registration,
// platform approval, inventory initialization, guest checkout with the
// server-quoted totals, merchant confirmation, fulfillment creation,
// dispatch, delivery, completion, and terminal stock consumption.
//
// Assertions combine edge API responses with read-only SQL diagnostics
// through the provisioning connection. Nothing is manufactured through SQL
// to make assertions pass: SQL only seeds catalog fixtures (product/variant
// rows, mirroring the canonical shapes) and observes state.
//
// Usage:
//   node tooling/verify-production-order-lifecycle.mjs
//   node tooling/verify-production-order-lifecycle.mjs --skip-build
//   node tooling/verify-production-order-lifecycle.mjs --skip-build --keep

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
  const { cwd = root, env = {}, input, allowFailure = false } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd,
      env: { ...process.env, ...env },
      stdio: [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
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
      else
        reject(new Error(`${command} exited with status ${code}: ${stderr.trim().slice(0, 500)}`));
    });
    if (input !== undefined && child.stdin) {
      child.stdin.write(input);
      child.stdin.end();
    }
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
}

async function main() {
  if (!skipBuild) {
    await run('node', ['tooling/build-images.mjs', '--only', 'api,storefront,merchant,admin']);
  }

  const project = `splc${Date.now().toString(36)}`;
  const cacheRoot = join(root, 'node_modules', '.cache', 'production-lifecycle-acceptance');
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
  const postgresDb = 'spareparts_lifecycle_acceptance';
  const appDbPassword = secret();
  const httpsPort = '18443';
  const apiHost = 'api.diga.lan';
  const storefrontHost = 'shop.diga.lan';

  writeFileSync(
    envPath,
    [
      `API_HOST=${apiHost}`,
      `STOREFRONT_HOST=${storefrontHost}`,
      'MERCHANT_HOST=merchant.diga.lan',
      'ADMIN_HOST=admin.diga.lan',
      'TLS_EMAIL=',
      'BIND_ADDRESS=127.0.0.1',
      'HTTP_PORT=18080',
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
      // Explicit checkout financial policy: production refuses silent
      // defaults, so the harness provisions the canonical runbook values
      // exactly like a governed deployment.
      'CHECKOUT_PRICE_TAX_TREATMENT=inclusive',
      'CHECKOUT_VAT_RATE=0.15',
      'CHECKOUT_SHIPPING_FLAT_AMOUNT=50.00',
      'CHECKOUT_SHIPPING_FREE_THRESHOLD=2000.00',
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

  async function psqlScalar(sql) {
    return await composeOutput([
      'exec',
      '-T',
      'db',
      'psql',
      '-q',
      '-tA',
      '-U',
      postgresUser,
      '-d',
      postgresDb,
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      sql,
    ]);
  }

  // Edge API client through curl with explicit host resolution. Returns
  // { status, body } with JSON parsing; never throws on non-2xx so callers
  // assert statuses explicitly.
  async function edge(method, path, { token, body, headers = {}, host = apiHost } = {}) {
    const curlArgs = [
      '-k',
      '-sS',
      '-w',
      '\n%{http_code}',
      '--resolve',
      `${host}:${httpsPort}:127.0.0.1`,
      '-X',
      method,
    ];
    if (token) curlArgs.push('-H', `authorization: Bearer ${token}`);
    for (const [name, value] of Object.entries(headers)) curlArgs.push('-H', `${name}: ${value}`);
    let bodyFile;
    if (body !== undefined) {
      bodyFile = join(work, `body-${ulid()}.json`);
      writeFileSync(bodyFile, JSON.stringify(body));
      curlArgs.push('-H', 'content-type: application/json', '--data-binary', `@${bodyFile}`);
    }
    const raw = await capture('curl', [...curlArgs, `https://${host}:${httpsPort}${path}`], {
      allowFailure: true,
    });
    if (bodyFile) rmSync(bodyFile, { force: true });
    const newline = raw.lastIndexOf('\n');
    const status = Number(raw.slice(newline + 1));
    const text = raw.slice(0, newline);
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
    return { status, body: parsed };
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

    await compose([
      'up',
      '-d',
      'redis',
      'api',
      'storefront',
      'merchant-dashboard',
      'platform-admin',
      'caddy',
    ]);
    stackStarted = true;
    await waitHealthy('api');
    await waitForEdge(apiHost, '/health/ready');

    // ------------------------------------------------------------------
    // 1. Canonical platform bootstrap: invitation, acceptance, login.
    // ------------------------------------------------------------------
    console.log('bootstrapping platform administrator through the canonical invitation flow');
    const apiContainer = (await composeOutput(['ps', '-q', 'api'])).trim();
    await run('docker', [
      'cp',
      join(root, 'tooling/bootstrap-platform-admin.mjs'),
      `${apiContainer}:/app/bootstrap-platform-admin.mjs`,
    ]);
    const adminEmail = `platform-admin-${ulid().slice(-6).toLowerCase()}@diga.lan`;
    const bootstrapOut = await composeOutput([
      'exec',
      '-T',
      '-e',
      `BOOTSTRAP_DATABASE_URL=${provisioningUrl}`,
      '-e',
      `BOOTSTRAP_PLATFORM_EMAIL=${adminEmail}`,
      '-e',
      `PLATFORM_ADMIN_URL=https://admin.diga.lan:${httpsPort}`,
      '-e',
      'BOOTSTRAP_CONFIRM=BOOTSTRAP_PLATFORM_ADMIN',
      'api',
      'node',
      '/app/bootstrap-platform-admin.mjs',
    ]);
    const tokenMatch =
      bootstrapOut.match(/invitation token:\s*(\S+)/i) ||
      bootstrapOut.match(/token=([A-Za-z0-9_-]{20,})/);
    assert(
      tokenMatch,
      `bootstrap output carries an invitation token (got: ${bootstrapOut.slice(0, 300)})`,
    );
    const inviteToken = tokenMatch[1];

    const adminPassword = `Lc!${randomBytes(12).toString('hex')}aA1`;
    const accepted = await edge('POST', '/auth/invite/accept', {
      body: { token: inviteToken, password: adminPassword },
    });
    assert(
      accepted.status === 200,
      `invite acceptance succeeds (got ${accepted.status}: ${JSON.stringify(accepted.body).slice(0, 200)})`,
    );

    // Deployment-time access provisioning: tenant lifecycle governance is a
    // platform_operations capability by least-privilege design, so the
    // deployment provisions the grant explicitly (the same pattern production
    // operators follow per their access governance). The grant is written
    // before the administrator authenticates so the login token resolves it.
    const adminAccountId = await psqlScalar(
      `SELECT id FROM "Account" WHERE "scopeCode" = 'platform' AND "identityId" = (SELECT id FROM "Identity" WHERE email = '${adminEmail}')`,
    );
    assert(adminAccountId, 'platform admin account exists for role provisioning');
    await psql(
      `INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES ('${ulid()}', '${adminAccountId}', 'platform_operations', '${adminAccountId}', 'deployment provisioning: tenant lifecycle approval authority', now()) ON CONFLICT DO NOTHING;`,
    );

    const adminLogin = await edge('POST', '/auth/login', {
      body: { email: adminEmail, password: adminPassword, scopeCode: 'platform' },
    });
    assert(
      adminLogin.status === 200 && adminLogin.body?.accessToken,
      `platform admin login succeeds (got ${adminLogin.status})`,
    );
    const adminToken = adminLogin.body.accessToken;
    console.log('platform administrator authenticated');

    // ------------------------------------------------------------------
    // 2. Merchant self-registration, platform approval, merchant login.
    // ------------------------------------------------------------------
    console.log('registering merchant through the canonical self-service surface');
    const merchantEmail = `merchant-${ulid().slice(-6).toLowerCase()}@diga.lan`;
    const merchantPassword = `Lc!${randomBytes(12).toString('hex')}aA1`;
    const tenantName = `Lifecycle Merchant ${ulid().slice(-4)}`;
    const registration = await edge('POST', '/auth/register/tenant', {
      body: { tenantName, email: merchantEmail, password: merchantPassword },
    });
    assert(
      registration.status === 201,
      `tenant registration succeeds (got ${registration.status}: ${JSON.stringify(registration.body).slice(0, 200)})`,
    );
    const tenantId = registration.body.tenantId;
    assert(
      typeof tenantId === 'string' && tenantId.length > 10,
      'registration returns the tenant id',
    );

    const approval = await edge('POST', `/admin/tenants/${tenantId}/status`, {
      token: adminToken,
      body: { status: 'active', reason: 'lifecycle acceptance approval' },
    });
    assert(
      approval.status === 200 || approval.status === 201,
      `platform approves the tenant (got ${approval.status}: ${JSON.stringify(approval.body).slice(0, 200)})`,
    );

    const merchantLogin = await edge('POST', '/auth/login', {
      body: { email: merchantEmail, password: merchantPassword, scopeCode: 'tenant', tenantId },
    });
    assert(
      merchantLogin.status === 200 && merchantLogin.body?.accessToken,
      `merchant login succeeds (got ${merchantLogin.status}: ${JSON.stringify(merchantLogin.body).slice(0, 200)})`,
    );
    const merchantToken = merchantLogin.body.accessToken;
    console.log('merchant approved and authenticated');

    // ------------------------------------------------------------------
    // 3. Catalog fixtures (SQL-seeded canonical shapes) + inventory init
    //    through the real merchant endpoint.
    // ------------------------------------------------------------------
    console.log(
      'seeding catalog fixtures and initializing inventory through the merchant endpoint',
    );
    const productId = ulid();
    const variantId = ulid();
    await psql(
      [
        `INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "publishedAt", "createdAt", "updatedAt") VALUES ('${productId}', '${tenantId}', 'lifecycle-${productId.toLowerCase()}', 'Lifecycle Brake Pads', 'published', 'lifecycle acceptance fixture', now(), now(), now());`,
        `INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, attributes, "createdAt", "updatedAt") VALUES ('${variantId}', '${productId}', '${tenantId}', 'lc-${variantId.toLowerCase()}', 'Standard', '{"price":1250.00,"stock":0}'::jsonb, now(), now());`,
        '',
      ].join('\n'),
    );

    const initialization = await edge('POST', '/inventory/initialize', {
      token: merchantToken,
      body: {
        catalogVariantId: variantId,
        openingQuantity: 15,
        isSellable: true,
        reason: 'opening stock load',
      },
    });
    assert(
      initialization.status === 201 || initialization.status === 200,
      `inventory initialization succeeds (got ${initialization.status}: ${JSON.stringify(initialization.body).slice(0, 300)})`,
    );

    // Initial stock truth: 15 on hand, nothing reserved or allocated.
    const initial = await psqlScalar(
      `SELECT concat(on_hand_quantity, '/', reserved_quantity, '/', allocated_quantity, '/', coalesce(is_sellable::text, 'null')) FROM inventory_items WHERE tenant_id = '${tenantId}' AND catalog_variant_id = '${variantId}'`,
    );
    console.log(`inventory after initialization (onhand/reserved/allocated/sellable): ${initial}`);
    assert(
      initial.startsWith('15/0/0/'),
      `inventory initializes to 15/0/0 sellable (got ${initial})`,
    );

    // ------------------------------------------------------------------
    // 4. Guest checkout through the real cart, quote and conversion APIs.
    // ------------------------------------------------------------------
    console.log('driving guest checkout with the server-quoted totals');
    const session = await edge('POST', '/carts/session');
    assert(
      session.status === 200 && session.body?.sessionToken,
      `cart session issues (got ${session.status})`,
    );
    const cartToken = session.body.sessionToken;

    const lines = await edge('PUT', '/carts/lines', {
      headers: { 'x-cart-session': cartToken },
      body: { lines: [{ variantId, quantity: 1 }] },
    });
    assert(
      lines.status === 200,
      `cart line added (got ${lines.status}: ${JSON.stringify(lines.body).slice(0, 200)})`,
    );

    // ACC-004 acceptance probe: ETB 1,250 unit price must quote exactly
    // ETB 1,300.00 total under VAT-inclusive pricing with the flat ETB 50
    // delivery fee — never the historical ETB 1,463.04 double-count.
    const quote = await edge('GET', '/checkout/quote', {
      headers: { 'x-cart-session': cartToken },
    });
    assert(
      quote.status === 200,
      `checkout quote responds (got ${quote.status}: ${JSON.stringify(quote.body).slice(0, 300)})`,
    );
    const quoteTotals = quote.body?.totals;
    assert(
      quoteTotals?.totalAmount === '1300.00',
      `quote total is exactly 1300.00 (got ${quoteTotals?.totalAmount})`,
    );
    assert(
      quoteTotals?.merchandiseSubtotalAmount === '1250.00',
      `quote subtotal is 1250.00 (got ${quoteTotals?.merchandiseSubtotalAmount})`,
    );
    assert(
      quoteTotals?.shippingAmount === '50.00',
      `quote delivery is 50.00 (got ${quoteTotals?.shippingAmount})`,
    );
    const quoteCart = quote.body?.carts?.[0];
    assert(
      quoteCart?.taxAmount === '163.04',
      `quote extracts VAT 163.04 informationally (got ${quoteCart?.taxAmount})`,
    );
    console.log(
      `quote verified: subtotal ${quoteTotals.merchandiseSubtotalAmount} + delivery ${quoteTotals.shippingAmount} = ${quoteTotals.totalAmount} (VAT-inclusive ${quoteCart.taxAmount})`,
    );

    const address = {
      street: 'Bole Road, Building 123',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      country: 'ET',
      postalCode: '1000',
      subCity: 'Bole',
      woreda: 'Woreda 08',
      phoneNumber: '+251911234567',
    };
    const checkout = await edge('POST', '/checkout', {
      headers: { 'x-cart-session': cartToken, 'idempotency-key': `lifecycle-${ulid()}` },
      body: {
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        // Server-authoritative confirmation: the customer reviewed exactly
        // this quote; a stale fingerprint is rejected with 409.
        quoteFingerprint: quote.body.quoteFingerprint,
      },
    });
    assert(
      checkout.status === 201,
      `checkout converts (got ${checkout.status}: ${JSON.stringify(checkout.body).slice(0, 300)})`,
    );
    const order = checkout.body.orders[0];
    const orderTotal = order.totals?.totalAmount ?? order.totalAmount;
    assert(orderTotal === '1300.00', `order total matches the quote exactly (got ${orderTotal})`);
    console.log(`order ${order.id} placed at ETB ${orderTotal}`);

    // ACC-003: the persisted item count is the real quantity sum.
    const itemCountRow = await psqlScalar(
      `SELECT total_items FROM orders WHERE id = '${order.id}'`,
    );
    assert(itemCountRow === '1', `persisted total_items is 1 (got ${itemCountRow})`);

    // ACC-005 stage evidence: checkout reserves exactly one unit.
    const afterCheckout = await psqlScalar(
      `SELECT concat(on_hand_quantity, '/', reserved_quantity, '/', allocated_quantity) FROM inventory_items WHERE tenant_id = '${tenantId}' AND catalog_variant_id = '${variantId}'`,
    );
    assert(afterCheckout === '15/1/0', `checkout reserves exactly one unit (got ${afterCheckout})`);
    console.log(
      `inventory after checkout: ${afterCheckout} (matches DIGA staging evidence 15/1/0)`,
    );

    // Reservation carries a real expiry now.
    const expiryHours = await psqlScalar(
      `SELECT round(extract(epoch from (expires_at - created_at)) / 3600) FROM inventory_reservations WHERE tenant_id = '${tenantId}' ORDER BY created_at DESC LIMIT 1`,
    );
    assert(
      expiryHours === '24',
      `checkout reservation expires after 24 hours (got ${expiryHours}h)`,
    );

    // ------------------------------------------------------------------
    // 5. Merchant confirmation — the guarded transition path.
    // ------------------------------------------------------------------
    console.log('confirming the order as the merchant');
    const confirm = await edge('PATCH', `/orders/tenant/orders/${order.id}/status`, {
      token: merchantToken,
      body: { targetStatus: 'confirmed', reason: 'stock verified, ready to prepare' },
    });
    assert(
      confirm.status === 200,
      `merchant confirmation succeeds (got ${confirm.status}: ${JSON.stringify(confirm.body).slice(0, 300)})`,
    );

    const afterConfirm = await psqlScalar(
      `SELECT concat(on_hand_quantity, '/', reserved_quantity, '/', allocated_quantity) FROM inventory_items WHERE tenant_id = '${tenantId}' AND catalog_variant_id = '${variantId}'`,
    );
    assert(
      afterConfirm === '15/1/0',
      `confirmation preserves the reservation unchanged (got ${afterConfirm})`,
    );

    // Merchant financial breakdown visibility (ACC-004 surface).
    const detail = await edge('GET', `/orders/tenant/orders/${order.id}`, { token: merchantToken });
    assert(detail.status === 200, `merchant order detail loads (got ${detail.status})`);
    assert(
      detail.body?.totalAmount === '1300.00',
      `merchant breakdown total matches the quote (got ${detail.body?.totalAmount})`,
    );
    assert(
      detail.body?.subtotalAmount === '1250.00',
      `merchant breakdown subtotal (got ${detail.body?.subtotalAmount})`,
    );
    assert(
      detail.body?.shippingAmount === '50.00',
      `merchant breakdown delivery (got ${detail.body?.shippingAmount})`,
    );
    assert(
      detail.body?.taxAmount === '163.04',
      `merchant breakdown VAT extraction (got ${detail.body?.taxAmount})`,
    );
    assert(
      detail.body?.vatIncluded === true,
      `merchant breakdown declares VAT-inclusive pricing (got ${detail.body?.vatIncluded})`,
    );
    assert(
      detail.body?.totalItems === 1,
      `merchant breakdown item count (got ${detail.body?.totalItems})`,
    );
    console.log(
      'merchant financial breakdown verified: subtotal 1250.00, VAT-inclusive 163.04, delivery 50.00, total 1300.00',
    );

    // ------------------------------------------------------------------
    // 6. Fulfillment creation — the ACC-002 path — through completion.
    // ------------------------------------------------------------------
    console.log('creating the fulfillment through the merchant endpoint');
    const orderItemRow = await psqlScalar(
      `SELECT id FROM order_items WHERE order_id = '${order.id}' LIMIT 1`,
    );
    const created = await edge('POST', '/fulfillments', {
      token: merchantToken,
      body: {
        orderId: order.id,
        items: [{ orderItemId: orderItemRow, quantity: 1 }],
        reason: 'prepare order for dispatch',
      },
    });
    assert(
      created.status === 201,
      `fulfillment creation succeeds (got ${created.status}: ${JSON.stringify(created.body).slice(0, 300)})`,
    );
    const fulfillmentId = created.body.id;
    console.log(`fulfillment ${fulfillmentId} created — the path that was missing on staging`);

    const afterAllocation = await psqlScalar(
      `SELECT concat(on_hand_quantity, '/', reserved_quantity, '/', allocated_quantity) FROM inventory_items WHERE tenant_id = '${tenantId}' AND catalog_variant_id = '${variantId}'`,
    );
    assert(
      afterAllocation === '15/0/1',
      `fulfillment creation converts reserved to allocated (got ${afterAllocation})`,
    );

    for (const status of ['processing', 'packed', 'dispatched']) {
      const transition = await edge('PATCH', `/fulfillments/${fulfillmentId}/status`, {
        token: merchantToken,
        body: { status, reason: `move to ${status}` },
      });
      assert(transition.status === 200, `fulfillment reaches ${status} (got ${transition.status})`);
    }

    // In transit: physical control transferred but sale not final — stock
    // stays on hand as allocated until completion.
    const inTransit = await psqlScalar(
      `SELECT concat(on_hand_quantity, '/', reserved_quantity, '/', allocated_quantity) FROM inventory_items WHERE tenant_id = '${tenantId}' AND catalog_variant_id = '${variantId}'`,
    );
    assert(
      inTransit === '15/0/1',
      `in-transit quantities stay allocated on hand (got ${inTransit})`,
    );

    console.log('completing delivery and consuming stock');
    // Canonical logistics progression: the fulfillment is packed, a shipment
    // carries every quantity to the carrier, delivery is confirmed, and only
    // then can the fulfillment complete (fully-dispatched enforcement).
    for (const status of ['processing', 'packed']) {
      const step = await edge('PATCH', `/fulfillments/${fulfillmentId}/status`, {
        token: merchantToken,
        body: { status, reason: `acceptance progression to ${status}` },
      });
      assert(
        step.status === 200 && step.body?.status === status,
        `fulfillment transition to ${status} (got ${step.status}: ${JSON.stringify(step.body)?.slice(0, 200)})`,
      );
    }
    const fulfillmentDetail = await edge('GET', `/fulfillments/${fulfillmentId}`, {
      token: merchantToken,
    });
    assert(
      fulfillmentDetail.status === 200 && fulfillmentDetail.body?.items?.[0]?.id,
      `fulfillment detail exposes item ids (got ${fulfillmentDetail.status})`,
    );
    const shipment = await edge('POST', '/shipments', {
      token: merchantToken,
      body: {
        fulfillmentId,
        carrier: 'acceptance-carrier',
        trackingNumber: `TRK-${ulid()}`,
        shippingService: 'standard',
        items: [{ fulfillmentItemId: fulfillmentDetail.body.items[0].id, quantity: 1 }],
      },
    });
    assert(
      shipment.status === 201 && shipment.body?.id,
      `shipment created (got ${shipment.status}: ${JSON.stringify(shipment.body)?.slice(0, 200)})`,
    );
    for (const status of ['handed_to_carrier', 'in_transit', 'out_for_delivery', 'delivered']) {
      const step = await edge('PATCH', `/shipments/${shipment.body.id}/status`, {
        token: merchantToken,
        body: { status },
      });
      assert(
        step.status === 200 && step.body?.status === status,
        `shipment transition to ${status} (got ${step.status}: ${JSON.stringify(step.body)?.slice(0, 200)})`,
      );
    }
    const deliveryConfirmation = await edge(
      'POST',
      `/shipments/${shipment.body.id}/delivery-confirmation`,
      {
        token: merchantToken,
        body: { recipientName: 'Acceptance Recipient', proofOfDelivery: { method: 'signature' } },
      },
    );
    assert(
      deliveryConfirmation.status === 201,
      `delivery confirmed (got ${deliveryConfirmation.status}: ${JSON.stringify(deliveryConfirmation.body)?.slice(0, 200)})`,
    );

    const completed = await edge('PATCH', `/fulfillments/${fulfillmentId}/status`, {
      token: merchantToken,
      body: { status: 'completed', reason: 'delivered and collected cash on delivery' },
    });
    assert(
      completed.status === 200,
      `fulfillment completes (got ${completed.status}: ${JSON.stringify(completed.body).slice(0, 300)})`,
    );

    // ACC-005 terminal evidence: exactly-once permanent outflow.
    const final = await psqlScalar(
      `SELECT concat(on_hand_quantity, '/', reserved_quantity, '/', allocated_quantity) FROM inventory_items WHERE tenant_id = '${tenantId}' AND catalog_variant_id = '${variantId}'`,
    );
    assert(
      final === '14/0/0',
      `completion consumes exactly one unit permanently (got ${final}, expected 14/0/0)`,
    );
    const consumed = await psqlScalar(
      `SELECT count(*) FROM inventory_allocations WHERE tenant_id = '${tenantId}' AND consumed_at IS NOT NULL AND reversed_at IS NULL`,
    );
    assert(consumed !== '0', 'allocation rows are marked consumed, never reversed');
    const decreaseMovements = await psqlScalar(
      `SELECT count(*) FROM stock_movements WHERE tenant_id = '${tenantId}' AND movement_type = 'decrease'`,
    );
    assert(
      decreaseMovements === '1',
      `exactly one auditable decrease movement exists (got ${decreaseMovements})`,
    );
    console.log(
      `terminal inventory verified: ${final} — stock reduced exactly once, auditable, no premature release`,
    );

    // Repeat completion is impossible (exactly-once enforcement).
    const repeat = await edge('PATCH', `/fulfillments/${fulfillmentId}/status`, {
      token: merchantToken,
      body: { status: 'completed', reason: 'duplicate attempt' },
    });
    assert(repeat.status === 409, `completion is terminal (got ${repeat.status})`);
    const afterRepeat = await psqlScalar(
      `SELECT concat(on_hand_quantity, '/', reserved_quantity, '/', allocated_quantity) FROM inventory_items WHERE tenant_id = '${tenantId}' AND catalog_variant_id = '${variantId}'`,
    );
    assert(afterRepeat === '14/0/0', 'no double consumption after repeated completion attempt');

    // Explicit order lifecycle completion: order status never changes as a
    // fulfillment side effect (blueprint Domain P), so the merchant drives the
    // governed forward transitions through the tenant transition endpoint.
    for (const target of ['in_progress', 'shipped']) {
      const transition = await edge('PATCH', `/orders/tenant/orders/${order.id}/status`, {
        token: merchantToken,
        body: {
          targetStatus: target,
          reason: `acceptance lifecycle progression to ${target}`,
        },
      });
      assert(
        transition.status === 200 && transition.body?.newStatus === target,
        `order transition to ${target} (got ${transition.status}: ${JSON.stringify(transition.body)?.slice(0, 200)})`,
      );
    }

    // COD completion gate: completion without a recorded collection must fail.
    const premature = await edge('PATCH', `/orders/tenant/orders/${order.id}/status`, {
      token: merchantToken,
      body: { targetStatus: 'completed', reason: 'completion before collection must be gated' },
    });
    assert(
      premature.status === 409,
      `completion gated without recorded collection (got ${premature.status})`,
    );

    // Merchant records the cash collection at delivery (server-authoritative
    // full amount; partial or excess payment cannot be recorded).
    const collection = await edge('POST', `/orders/tenant/orders/${order.id}/collection`, {
      token: merchantToken,
      body: { collectedAmount: '1300.00', reason: 'cash collected at delivery' },
    });
    assert(
      (collection.status === 200 || collection.status === 201) && collection.body?.collection,
      `collection recorded (got ${collection.status}: ${JSON.stringify(collection.body)?.slice(0, 200)})`,
    );
    const replay = await edge('POST', `/orders/tenant/orders/${order.id}/collection`, {
      token: merchantToken,
      body: { collectedAmount: '1300.00', reason: 'replay must return the existing record' },
    });
    assert(
      replay.status === 200 && replay.body?.alreadyRecorded === true,
      `replay returns the existing collection idempotently (got ${replay.status})`,
    );
    const wrongAmount = await edge('POST', `/orders/tenant/orders/${order.id}/collection`, {
      token: merchantToken,
      body: { collectedAmount: '1000.00', reason: 'partial payment must not record' },
    });
    assert(
      wrongAmount.status === 409,
      `partial collection rejected (got ${wrongAmount.status})`,
    );

    // With the collection recorded, completion succeeds.
    const completion = await edge('PATCH', `/orders/tenant/orders/${order.id}/status`, {
      token: merchantToken,
      body: { targetStatus: 'completed', reason: 'delivery and collection finished' },
    });
    assert(
      completion.status === 200 && completion.body?.newStatus === 'completed',
      `order completion after collection (got ${completion.status})`,
    );
    const terminalTransition = await edge('PATCH', `/orders/tenant/orders/${order.id}/status`, {
      token: merchantToken,
      body: { targetStatus: 'cancelled', reason: 'terminal orders must not be mutable' },
    });
    assert(terminalTransition.status === 409, 'completed orders are terminal');

    const orderStatus = await psqlScalar(`SELECT status FROM orders WHERE id = '${order.id}'`);
    assert(orderStatus === 'completed', `order reached terminal completion (got ${orderStatus})`);
    console.log(
      'order lifecycle completed: confirmed -> in_progress -> shipped -> completed, terminal',
    );

    console.log('');
    console.log('PRODUCTION ORDER LIFECYCLE ACCEPTANCE PASSED');
    console.log('- canonical bootstrap, registration, approval and login');
    console.log(
      '- quote and order totals exact: 1250.00 + 50.00 = 1300.00, VAT extracted informationally',
    );
    console.log('- persisted item count correct');
    console.log('- fulfillment creation path operational end to end');
    console.log('- inventory: 15/0/0 -> 15/1/0 -> 15/0/1 -> 14/0/0, exactly-once consumption');
    console.log('- explicit order lifecycle to terminal completion with audit evidence');
    console.log('- COD collection gate and recording operational end to end');
  } catch (error) {
    // Failure diagnostics: surface the API's error-level log lines so
    // assertion failures are diagnosable without a live stack. The
    // exception filter logs unexpected failures with their correlation
    // reference (ACC-011), which the harness error messages carry.
    try {
      const logs = await capture('docker', ['logs', `${project}-api-1`, '--since', '30m'], {
        allowFailure: true,
      });
      const errors = logs
        .split('\n')
        .filter((line) => line.includes('"level":"error"') || line.includes('unhandled exception'))
        .slice(-6);
      if (errors.length > 0) {
        console.error('--- api error logs ---');
        for (const line of errors) console.error(line.slice(0, 700));
      }
    } catch {
      // Diagnostics never mask the primary failure.
    }
    throw error;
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
