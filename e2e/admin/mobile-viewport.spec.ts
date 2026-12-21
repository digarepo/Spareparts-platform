import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { totpCode } from '../helpers/totp';

/**
 * Admin mobile viewport usability sweep.
 *
 * Platform operators may need to triage governance surfaces from a phone.
 * One real MFA sign-in drives all assertions inside a single test to
 * respect the authentication rate lane. Uses a dedicated dev server when
 * E2E_ADMIN_BASE is set (the pinned 3003 port can be occupied by another
 * worktree).
 */

const credentials = loadE2ECredentials();
const ADMIN_BASE = process.env.E2E_ADMIN_BASE ?? '';
const MOBILE = { width: 375, height: 812 };

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(1);
}

test.describe('admin mobile viewport', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );
  test.use({ viewport: MOBILE });

  test('sign-in and governance surfaces render without horizontal overflow', async ({ page }) => {
    await page.goto(`${ADMIN_BASE}/sign-in`);
    await expect(page.getByLabel(/email/i).first()).toBeVisible({ timeout: 20_000 });
    await expectNoHorizontalOverflow(page);

    await page.getByLabel(/email/i).first().fill(credentials!.adminEmail);
    await page.getByLabel(/^password/i).fill(credentials!.password);
    await page.getByRole('button', { name: /sign in/i }).click();
    const mfaField = page.getByLabel(/verification code/i);
    await expect(mfaField).toBeVisible({ timeout: 15_000 });
    await mfaField.fill(totpCode(credentials!.adminTotpSecret));
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page).not.toHaveURL(/sign-in/, { timeout: 20_000 });

    await expect(page.locator('main')).not.toBeEmpty({ timeout: 15_000 });
    await page.waitForLoadState('networkidle');
    await expectNoHorizontalOverflow(page);

    for (const surface of ['/audit', '/policies']) {
      await page.goto(`${ADMIN_BASE}${surface}`);
      await expect(page.locator('main')).not.toBeEmpty({ timeout: 15_000 });
      await page.waitForLoadState('networkidle');
      await expectNoHorizontalOverflow(page);
    }
  });
});
