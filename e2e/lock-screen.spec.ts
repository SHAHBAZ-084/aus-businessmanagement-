import { test, expect } from '@playwright/test';
import { signInAsAdmin } from './helpers/auth';

/** Section 18 test 3 — logo lock. */
test.describe('Lock screen (§18 #3)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await signInAsAdmin(page);
  });

  test('logo click shows Screen locked; sign-in returns to dashboard', async ({ page }) => {
    await page.getByRole('button', { name: 'Lock screen' }).click();
    await expect(page.getByRole('heading', { name: 'Screen locked' })).toBeVisible();
    await expect(page.locator('header.top')).toHaveCount(0);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password').fill('1234');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'City Nest Services' })).toBeVisible();
  });
});