import { test, expect, type Page } from '@playwright/test';
import { signInAsAdmin } from './helpers/auth';
import { bridgeInvoke, walkAllPages } from './helpers/bridge';

type Markers = {
  businessId: number;
  contactCount: number;
  clientCount: number;
  jobCount: number;
  payslipCount: number;
  auditCount: number;
  oldestContactFolio: string;
  newestContactFolio: string;
  oldestContactName: string;
  newestContactName: string;
  client201Folio: string;
  client201Name: string;
  oldestJobNo: number;
  newestJobNo: number;
  job201No: number;
  oldestPayslipId: number;
  newestPayslipId: number;
  oldestAuditText: string;
  newestAuditText: string;
  historyContactId: number;
  historyContactName: string;
  historyOldestText: string;
  historyNewestText: string;
};

/** Walk numbered TablePager (First/Prev/Next/Last) until text is visible. */
async function pageUntilVisible(page: Page, text: string | RegExp, prefer: 'first' | 'last' = 'last') {
  const target = page.getByText(text).first();
  if ((await target.count()) > 0) {
    await target.scrollIntoViewIfNeeded();
    return;
  }
  const edge = page.getByRole('button', { name: prefer === 'last' ? 'Last' : 'First' }).last();
  if ((await edge.count()) > 0 && (await edge.isEnabled())) {
    await edge.click();
    await page.waitForTimeout(200);
  }
  for (let i = 0; i < 400; i++) {
    if ((await target.count()) > 0) {
      await target.scrollIntoViewIfNeeded();
      return;
    }
    const nextName = prefer === 'last' ? 'Previous' : 'Next';
    const btn = page.getByRole('button', { name: nextName }).last();
    if ((await btn.count()) === 0 || !(await btn.isEnabled())) break;
    await btn.click();
    await page.waitForTimeout(80);
  }
  await expect(target).toBeVisible({ timeout: 10_000 });
  await target.scrollIntoViewIfNeeded();
}

/** Cursor "Load more" (AsyncSelect / legacy lists). */
async function clickLoadMoreUntilVisible(page: Page, text: string | RegExp, maxClicks = 60) {
  const target = page.getByText(text).first();
  for (let i = 0; i < maxClicks; i++) {
    if ((await target.count()) > 0) {
      await target.scrollIntoViewIfNeeded();
      return;
    }
    const btn = page.getByRole('button', { name: 'Load more' }).last();
    if ((await btn.count()) === 0) break;
    await btn.scrollIntoViewIfNeeded();
    await btn.click();
    await page
      .getByRole('button', { name: 'Loading…' })
      .waitFor({ state: 'hidden', timeout: 60_000 })
      .catch(() => undefined);
    await page.waitForTimeout(50);
  }
  await expect(target).toHaveCount(1, { timeout: 5_000 });
  await target.scrollIntoViewIfNeeded();
}

async function unlockAdmin(page: Page) {
  await page.getByRole('button', { name: 'Admin' }).click();
  await expect(page.getByRole('heading', { name: 'Admin sign in' })).toBeVisible();
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('1234');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('ADMIN – WHOLE SYSTEM')).toBeVisible();
}

async function pickAsyncOption(page: Page, placeholder: string, query: string, option: RegExp) {
  const input = page.getByPlaceholder(placeholder);
  await input.click();
  await input.fill(query);
  await expect(page.getByRole('button', { name: option }).first()).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: option }).first().click();
}

test.describe('Paging reachability (1k+ rows)', () => {
  test.describe.configure({ timeout: 360_000 });

  let markers: Markers;

  test.beforeAll(async () => {
    markers = await bridgeInvoke<Markers>('e2e:seedPagingReachability');
    expect(markers.clientCount).toBeGreaterThanOrEqual(400);
    expect(markers.contactCount).toBeGreaterThanOrEqual(1000);
    expect(markers.jobCount).toBeGreaterThanOrEqual(1000);
    expect(markers.payslipCount).toBeGreaterThanOrEqual(1000);
    expect(markers.auditCount).toBeGreaterThanOrEqual(5000);
  });

  test('API walk: no gaps/dupes; totals match SQL counts', async () => {
    // Refresh markers so incidental audit rows from other suites don't flake the count
    markers = await bridgeInvoke<Markers>('e2e:seedPagingReachability');
    const biz = markers.businessId;

    const contacts = await walkAllPages(
      (cursor) =>
        bridgeInvoke<{ rows: Array<{ id: number }>; nextCursor: string | null }>(
          'contacts:listPage',
          [biz, { limit: 50, cursor }]
        ),
      (r) => r.id
    );
    expect(contacts.length).toBe(markers.contactCount);

    const jobs = await walkAllPages(
      (cursor) =>
        bridgeInvoke<{ rows: Array<{ job_no: number }>; nextCursor: string | null }>(
          'jobs:listPage',
          [biz, { limit: 50, cursor, activeOnly: true }]
        ),
      (r) => r.job_no
    );
    expect(jobs.length).toBe(markers.jobCount);

    const payslips = await walkAllPages(
      (cursor) =>
        bridgeInvoke<{ rows: Array<{ id: number }>; nextCursor: string | null }>(
          'payroll:listPayslipsPage',
          [biz, { limit: 50, cursor }]
        ),
      (r) => r.id
    );
    expect(payslips.length).toBe(markers.payslipCount);

    const audit = await walkAllPages(
      (cursor) =>
        bridgeInvoke<{ rows: Array<{ audit_no: number }>; nextCursor: string | null }>(
          'audit:listPage',
          [{ limit: 50, cursor }]
        ),
      (r) => r.audit_no
    );
    // Re-read count after the walk in case anything logged mid-test
    const fresh = await bridgeInvoke<Markers>('e2e:seedPagingReachability');
    expect(audit.length).toBe(fresh.auditCount);
  });

  test('UI: Contacts pager reaches oldest+newest', async ({ page }) => {
    markers = await bridgeInvoke<Markers>('e2e:seedPagingReachability');
    await page.goto('/');
    await signInAsAdmin(page);
    await page.getByRole('button', { name: 'Contacts' }).click();
    await expect(page.getByRole('heading', { name: 'Contacts' })).toBeVisible();
    await expect(page.getByText(markers.oldestContactName)).toBeVisible();
    await pageUntilVisible(page, markers.newestContactName, 'last');
  });

  test('UI: Jobs pager reaches oldest+newest', async ({ page }) => {
    markers = await bridgeInvoke<Markers>('e2e:seedPagingReachability');
    await page.goto('/');
    await signInAsAdmin(page);
    await page.getByRole('button', { name: 'Jobs', exact: true }).click();
    // DESC by job_no — newest marker is on page 1
    await expect(page.getByText('ZZZ Newest Paging Job')).toBeVisible();
    // Filter — oldest may not sit on the absolute last page when demo jobs have lower job_nos
    await page.getByPlaceholder('Filter...').fill('AAA Oldest Paging Job');
    await expect(page.getByText('AAA Oldest Paging Job')).toBeVisible({ timeout: 15_000 });
  });

  test('UI: Payslips pager reaches oldest+newest', async ({ page }) => {
    markers = await bridgeInvoke<Markers>('e2e:seedPagingReachability');
    await page.goto('/');
    await signInAsAdmin(page);
    await page.getByRole('button', { name: 'Accounts' }).click();
    await page.getByRole('button', { name: 'Payroll' }).click();
    await page.getByRole('button', { name: 'Payslips', exact: true }).click();
    await expect(
      page.getByText(String(markers.newestPayslipId), { exact: true }).first()
    ).toBeVisible();
    await pageUntilVisible(page, String(markers.oldestPayslipId), 'last');
  });

  test('UI: Audit log pager reaches beyond newest 200', async ({ page }) => {
    markers = await bridgeInvoke<Markers>('e2e:seedPagingReachability');
    await page.goto('/');
    await signInAsAdmin(page);
    await unlockAdmin(page);
    await page.getByRole('button', { name: 'Audit log' }).click();
    await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
    await expect(page.getByText(markers.newestAuditText)).toBeVisible();
    await pageUntilVisible(page, markers.oldestAuditText, 'last');
  });

  test('UI: 201st client in Add Invoice; 201st job in Add Bills; contact history', async ({
    page,
  }) => {
    markers = await bridgeInvoke<Markers>('e2e:seedPagingReachability');
    await page.goto('/');
    await signInAsAdmin(page);

    // Prove search finds the 201st client via bridge first (same path as AsyncSelect)
    const clientSearch = await bridgeInvoke<{
      rows: Array<{ id: number; name: string }>;
      nextCursor: string | null;
    }>('contacts:listPage', [
      markers.businessId,
      { limit: 50, type: 'Client', q: 'TwoOhOne' },
    ]);
    expect(clientSearch.rows.some((r) => r.name === markers.client201Name)).toBe(true);

    const jobSearch = await bridgeInvoke<{
      rows: Array<{ job_no: number; summary: string }>;
      nextCursor: string | null;
    }>('jobs:listPage', [markers.businessId, { limit: 50, q: 'TwoOhOne' }]);
    expect(jobSearch.rows.some((r) => r.job_no === markers.job201No)).toBe(true);

    // Add Invoice — type-ahead to client 201 (beyond first 200 if capped)
    await page.getByRole('button', { name: 'Accounts' }).click();
    await page.getByRole('button', { name: 'Invoices' }).click();
    await page.getByRole('button', { name: 'Add Invoices' }).click();
    await expect(page.getByRole('heading', { name: 'Add Invoice' })).toBeVisible();
    await pickAsyncOption(
      page,
      'Search clients…',
      'TwoOhOne',
      new RegExp(markers.client201Name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    );

    // Add Bills — job 201
    await page.getByRole('button', { name: 'Bills' }).click();
    await page.getByRole('button', { name: 'Add Bills' }).click();
    await expect(page.getByRole('heading', { name: 'Add Bills' })).toBeVisible();
    await pickAsyncOption(
      page,
      'None',
      'TwoOhOne',
      new RegExp(`#${markers.job201No}`)
    );

    // Contact Recent History — SQL-filtered, Load more past newest 200 of global list
    await page.getByRole('button', { name: 'Contacts' }).click();
    await page.getByPlaceholder('Filter...').fill('History Contact');
    await expect(page.getByText(markers.historyContactName)).toBeVisible({ timeout: 15_000 });
    await page.getByText(markers.historyContactName).click();
    await expect(page.getByRole('heading', { name: markers.historyContactName })).toBeVisible();
    await expect(page.getByText('Recent History')).toBeVisible();
    await expect(page.getByText(markers.historyNewestText)).toBeVisible();
    await clickLoadMoreUntilVisible(page, markers.historyOldestText);
  });
});
