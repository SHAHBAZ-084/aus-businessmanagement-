import { test, expect } from '@playwright/test';
import { expectSignInCard, signIn, signInAsAdmin } from './helpers/auth';

/** Section 18 tests 1–2, R-1 (general sign-in card). */
test.describe('Sign in / launch (R-1, §18 #1–2)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('§18 #1 — sign-in overlay covers the app', async ({ page }) => {
    await expectSignInCard(page);
    await expect(page.getByLabel('Username')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
  });

  test('§18 #2 — wrong password then admin unlocks CNS dashboard', async ({ page }) => {
    await signIn(page, 'admin', 'wrong');
    await expect(page.getByText('Wrong username or password.')).toBeVisible();
    await signInAsAdmin(page);
  });
});