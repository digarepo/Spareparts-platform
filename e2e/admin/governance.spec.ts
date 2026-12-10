import { expect, test } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { totpCode } from '../helpers/totp';

/**
 * TEST14-062 — platform admin governance e2e.
 *
 * Signs in as the development platform admin through the real form,
 * completing the real mandatory-MFA verification with a TOTP code generated
 * from the dev enrollment secret, then verifies governance surfaces render:
 * the audit explorer and the operational policies catalog. Requires
 * `node tooling/provision-e2e-accounts.mjs` plus running dev servers.
 */

const credentials = loadE2ECredentials();

test.describe('platform governance', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test.beforeEach(async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel(/email/i).first().fill(credentials!.adminEmail);
    await page.getByLabel(/^password/i).fill(credentials!.password);
    await page.getByRole('button', { name: /sign in/i }).click();

    // Mandatory MFA: the form presents the verification-code step.
    const mfaField = page.getByLabel(/verification code/i);
    await expect(mfaField).toBeVisible({ timeout: 15_000 });
    await mfaField.fill(totpCode(credentials!.adminTotpSecret));
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 });
  });

  test('mfa sign-in reaches the authenticated admin shell', async ({ page }) => {
    await expect(page.locator('main')).not.toBeEmpty();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.reload();
    expect(errors).toEqual([]);
  });

  test('audit explorer renders the normalized governance feed', async ({ page }) => {
    await page.goto('/audit');
    await expect(page).toHaveURL(/audit/);
    await expect(page.locator('main')).not.toBeEmpty();
    // The feed either lists real audit events or an explicit empty state.
    const content = page.locator('table, [role="table"], ol, ul, article').first();
    await expect(content).toBeVisible({ timeout: 15_000 });
  });

  test('policies catalog renders operational rules with effective values', async ({ page }) => {
    await page.goto('/policies');
    await expect(page).toHaveURL(/policies/);
    await expect(page.locator('main')).not.toBeEmpty();
    const content = page.locator('table, [role="table"], ol, ul, article').first();
    await expect(content).toBeVisible({ timeout: 15_000 });
  });
});
