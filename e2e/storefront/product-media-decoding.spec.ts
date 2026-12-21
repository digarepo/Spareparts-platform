import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { ulid } from 'ulid';

/**
 * Real-browser product media decoding regression (staging acceptance defect:
 * CSP `img-src` blocked cross-origin product media, rendering alt text only).
 *
 * Seeds a published product with an active image asset and real object bytes
 * directly in the dev database and media root — mirroring the API boundary
 * seeding pattern — then verifies in a real browser that:
 * - media URLs are same-origin proxy-relative (`/api/catalog/media-files/...`),
 * - every product image actually decodes (naturalWidth/naturalHeight > 0) —
 *   HTTP 200 alone is insufficient evidence,
 * - no Content Security Policy violation is reported by the browser.
 */

function databaseUrl(): string {
  const env = readFileSync(join(process.cwd(), '.env'), 'utf8');
  const line = env.split('\n').find((entry) => entry.startsWith('DATABASE_URL='));
  if (!line) throw new Error('DATABASE_URL missing from .env');
  return line.slice('DATABASE_URL='.length).trim().replace(/^"|"$/g, '');
}

const tenantId = ulid();
const productId = ulid();
const assetId = ulid();
const variantId = ulid();
const objectKey = `tenant/${tenantId}/${assetId}`;
const mediaRoot = join(process.cwd(), 'apps', 'api', '.data', 'media');

// A valid 1x1 transparent PNG — enough for the browser decoder to produce
// non-zero naturalWidth/naturalHeight.
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('storefront product media decoding', () => {
  test.describe.configure({ mode: 'serial' });
  let client: pg.Client;
  let objectPath = '';

  test.beforeAll(async () => {
    client = new pg.Client({ connectionString: databaseUrl() });
    await client.connect();
    await client.query(
      `INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES ($1, 'Media Decode Tenant', 'active', now(), now())`,
      [tenantId],
    );
    await client.query(
      `INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'Media Decode Product', 'published', 'browser decoding fixture', now(), now())`,
      [productId, tenantId, `media-decode-${productId.toLowerCase()}`],
    );
    await client.query(
      `INSERT INTO "media_assets" (id, tenant_id, kind, status, content_type, byte_size, object_key, alt_text, created_by, created_at, updated_at, deleted_at) VALUES ($1, $2, 'image', 'active', 'image/png', $3, $4, 'decode alt', $1, now(), now(), null)`,
      [assetId, tenantId, PNG_BYTES.length, objectKey],
    );
    // Gallery images project per variant: product-level media (null
    // variantId) applies to every variant, and a product renders no gallery
    // without at least one variant.
    await client.query(
      `INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'Decode Variant', now(), now())`,
      [variantId, productId, tenantId, `decode-${variantId.toLowerCase()}`],
    );
    await client.query(
      `INSERT INTO "product_media" (id, tenant_id, product_id, media_asset_id, position, alt_text, created_at, updated_at) VALUES ($1, $2, $3, $4, 0, 'decode gallery alt', now(), now())`,
      [ulid(), tenantId, productId, assetId],
    );
    objectPath = join(mediaRoot, objectKey);
    mkdirSync(join(mediaRoot, 'tenant', tenantId), { recursive: true });
    writeFileSync(objectPath, PNG_BYTES);
  });

  test.afterAll(async () => {
    await client?.query(`DELETE FROM "product_media" WHERE product_id = $1`, [productId]);
    await client?.query(`DELETE FROM "media_assets" WHERE id = $1`, [assetId]);
    await client?.query(`DELETE FROM "Variant" WHERE id = $1`, [variantId]);
    await client?.query(`DELETE FROM "Product" WHERE id = $1`, [productId]);
    await client?.query(`DELETE FROM "Tenant" WHERE id = $1`, [tenantId]);
    await client?.end();
    if (objectPath && existsSync(objectPath)) {
      rmSync(join(mediaRoot, 'tenant', tenantId), { recursive: true, force: true });
    }
  });

  test('product detail images are same-origin and decode in a real browser without CSP violations', async ({
    page,
  }) => {
    const cspViolations: string[] = [];
    page.on('console', (message) => {
      const text = message.text();
      if (/content security policy|violates the following/i.test(text)) {
        cspViolations.push(text);
      }
    });

    await page.goto(`/products/${productId}`);
    const images = page.locator('img[alt*="decode"]');
    await expect(images.first()).toBeVisible({ timeout: 20_000 });

    const count = await images.count();
    expect(count).toBeGreaterThan(0);

    for (let index = 0; index < count; index += 1) {
      const image = images.nth(index);
      const src = await image.getAttribute('src');
      // Same-origin proxy-relative URL: no cross-origin media dependency,
      // no environment-specific domain baked in.
      expect(src, 'media URL must be same-origin proxy-relative').toMatch(
        /^\/api\/catalog\/media-files\//,
      );
      // The decisive evidence: the browser actually decoded image bytes.
      // CSP-blocked or missing images keep naturalWidth/naturalHeight at 0.
      await expect
        .poll(
          async () =>
            image.evaluate((element: HTMLImageElement) => ({
              width: element.naturalWidth,
              height: element.naturalHeight,
            })),
          { timeout: 10_000 },
        )
        .toEqual({ width: 1, height: 1 });
    }

    expect(cspViolations, 'browser reported CSP violations').toEqual([]);
  });
});
