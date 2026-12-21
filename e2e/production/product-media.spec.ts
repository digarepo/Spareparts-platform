import { expect, test } from '@playwright/test';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required; run tooling/verify-production-media.mjs`);
  }
  return value;
}

const fixture = {
  productId: requiredEnv('PRODUCTION_MEDIA_PRODUCT_ID'),
  imagePath: requiredEnv('PRODUCTION_MEDIA_IMAGE_PATH'),
  videoPath: requiredEnv('PRODUCTION_MEDIA_VIDEO_PATH'),
  compliancePath: requiredEnv('PRODUCTION_MEDIA_COMPLIANCE_PATH'),
  complianceDocumentId: requiredEnv('PRODUCTION_MEDIA_COMPLIANCE_DOCUMENT_ID'),
};

/**
 * Production-shaped product-media acceptance (ACC-001).
 *
 * The fixture is provisioned into the disposable deployment stack by
 * tooling/verify-production-media.mjs. This test intentionally runs through
 * the Caddy reverse proxy, never through vite dev servers or direct API ports.
 */
test.describe('production product media acceptance', () => {
  test('images decode, video is permitted and decodable, and compliance evidence stays private', async ({
    page,
  }) => {
    const cspViolations: string[] = [];
    page.on('console', (message) => {
      const text = message.text();
      if (/content security policy|violates the following/i.test(text)) {
        cspViolations.push(text);
      }
    });

    const documentResponse = await page.goto(`/products/${fixture.productId}`);
    expect(documentResponse, 'product document response').not.toBeNull();
    expect(documentResponse!.status()).toBe(200);

    const csp = documentResponse!.headers()['content-security-policy'];
    expect(csp, 'production document must carry a CSP').toBeTruthy();
    expect(csp).toContain("img-src 'self'");
    expect(csp).toContain("media-src 'self'");
    expect(csp).not.toContain('localhost');
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");

    const images = page.locator('img[alt*="production gallery alt"]');
    await expect(images.first()).toBeVisible({ timeout: 20_000 });
    expect(await images.count()).toBeGreaterThan(0);

    for (const image of await images.all()) {
      expect(await image.getAttribute('src')).toBe(fixture.imagePath);
      await expect
        .poll(async () =>
          image.evaluate((element: HTMLImageElement) => ({
            width: element.naturalWidth,
            height: element.naturalHeight,
          })),
        )
        .toEqual({ width: 1, height: 1 });
    }

    // Video acceptance: create a real media element in the production document.
    // A CSP violation would prevent the request before playback; successful
    // metadata decoding proves both the media-src policy and object serving.
    const videoResponses: { status: number; contentType: string }[] = [];
    page.on('response', (response) => {
      if (response.url().includes(fixture.videoPath)) {
        videoResponses.push({
          status: response.status(),
          contentType: response.headers()['content-type'] ?? '',
        });
      }
    });

    const playback = await page.evaluate(async (src) => {
      return await new Promise<{
        event: string;
        error: number | null;
        duration: number;
        videoWidth: number;
        videoHeight: number;
      }>((resolve) => {
        const video = document.createElement('video');
        video.preload = 'metadata';
        video.muted = true;
        video.src = src;
        video.style.position = 'fixed';
        video.style.inset = '0 auto auto 0';
        video.style.width = '1px';
        video.style.height = '1px';
        video.style.opacity = '0.01';
        document.body.appendChild(video);

        const finish = (event: string) => {
          window.clearTimeout(timer);
          resolve({
            event,
            error: video.error?.code ?? null,
            duration: video.duration,
            videoWidth: video.videoWidth,
            videoHeight: video.videoHeight,
          });
          video.remove();
        };
        const timer = window.setTimeout(() => finish('timeout'), 8_000);
        video.addEventListener('loadedmetadata', () => finish('loadedmetadata'), { once: true });
        video.addEventListener('error', () => finish('error'), { once: true });
      });
    }, fixture.videoPath);

    expect(playback).toMatchObject({
      event: 'loadedmetadata',
      error: null,
      duration: 1,
      videoWidth: 16,
      videoHeight: 16,
    });
    expect(
      videoResponses.length,
      'video object request reached the API through the proxy',
    ).toBeGreaterThan(0);
    expect(videoResponses[0].status).toBe(200);
    expect(videoResponses[0].contentType).toContain('video/mp4');

    // Compliance objects intentionally share object storage but live in a
    // separate private table. Even with the exact object key, the public
    // product-media capability route must not expose them. These probes run
    // inside Chromium because page.request uses Node DNS and therefore cannot
    // use Chromium's host-resolver-rules test mapping.
    const complianceAccess = await page.evaluate(
      async ({ publicPath, privatePath }) => {
        const [publicResponse, privateResponse] = await Promise.all([
          fetch(publicPath, { credentials: 'omit' }),
          fetch(privatePath, { credentials: 'omit' }),
        ]);
        return {
          publicStatus: publicResponse.status,
          privateStatus: privateResponse.status,
        };
      },
      {
        publicPath: fixture.compliancePath,
        privatePath: `/api/tenant/settings/documents/${fixture.complianceDocumentId}/content`,
      },
    );
    expect(complianceAccess.publicStatus).toBe(404);
    expect([401, 403]).toContain(complianceAccess.privateStatus);

    expect(cspViolations, 'browser reported CSP violations').toEqual([]);
  });
});
