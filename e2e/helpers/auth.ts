import { expect, type Page } from '@playwright/test';

export async function expectSignInCard(page: Page): Promise<void> {
  await expect(page.getByText('Property Business Management', { exact: true })).toBeVisible();
  await expect(page.getByText('Property care and maintenance')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('.lk-overlay')).toBeVisible();
  await expect(page.locator('header.top')).toHaveCount(0);
  await expect(page.locator('nav.sd')).toHaveCount(0);
}

export async function signIn(page: Page, username: string, password: string): Promise<void> {
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

export async function signInAsAdmin(page: Page): Promise<void> {
  await signIn(page, 'admin', '1234');
  await expect(page.locator('.lk-overlay')).toHaveCount(0);
  await expect(page.locator('header.top')).toBeVisible();
  await expect(page.locator('nav.sd button.on', { hasText: 'Dashboard' })).toBeVisible();
  const bizHeading = page.locator('main h1.ti');
  await expect(bizHeading).toBeVisible();
  if (process.env.PBM_E2E_REUSE_DEV !== '1') {
    await expect(bizHeading).toHaveText('City Nest Services');
    const g1 = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--g1').trim()
    );
    expect(g1).toBe('#4cc2ec');
  }
}