import { expect, test } from '@playwright/test';

/**
 * Phase 2.1 Gate J / Phase 3 integration flow: real browser against Vite
 * dev (proxy) + workerd smoke backend (real Better Auth + memory
 * adapters, no API interception). Run separately from viewport evidence:
 *   npm run test:e2e:integration   (playwright.integration.config.ts
 *   starts both servers; excluded from the default viewport run).
 */
async function registerViaUi(page: import('@playwright/test').Page, emailPrefix: string) {
  const stamp = Date.now();
  await page.goto('/register');
  await page.getByLabel(/full name/i).fill('Browser Smoke');
  await page.getByLabel(/^email$/i).fill(`${emailPrefix}-${stamp}@example.com`);
  await page.getByLabel(/password \(at least 10/i).fill('browser-password-10');
  await page.getByLabel(/confirm password/i).fill('browser-password-10');
  await page.getByRole('button', { name: /create account/i }).click();
  await expect(page.getByRole('heading', { name: /overview/i })).toBeVisible({
    timeout: 20_000,
  });
  return stamp;
}

test('register via UI, create organization, land on organization page', async ({ page }) => {
  const stamp = await registerViaUi(page, 'browser');

  await page.goto('/organization');
  await page
    .getByLabel(/organization name/i)
    .first()
    .fill(`Browser Org ${stamp}`);
  await page.getByRole('button', { name: /create organization/i }).click();

  await expect(page.getByRole('heading', { name: new RegExp(`Browser Org ${stamp}`) })).toBeVisible(
    { timeout: 20_000 },
  );
});

test('logout via UI returns to login gate', async ({ page }) => {
  await registerViaUi(page, 'browser2');

  await page.getByRole('button', { name: /account menu for/i }).click();
  await page.getByRole('menuitem', { name: /sign out/i }).click();
  await expect(page.getByRole('heading', { name: /sign in to fixflow/i })).toBeVisible({
    timeout: 20_000,
  });
});

test('refreshing a protected nested route preserves the session', async ({ page }) => {
  const stamp = await registerViaUi(page, 'browser3');

  await page.goto('/organization');
  await page
    .getByLabel(/organization name/i)
    .first()
    .fill(`Refresh Org ${stamp}`);
  await page.getByRole('button', { name: /create organization/i }).click();
  await expect(page.getByRole('heading', { name: /^organization$/i })).toBeVisible({
    timeout: 20_000,
  });

  await page.reload();
  await expect(page.getByRole('heading', { name: /^organization$/i })).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByText(`Refresh Org ${stamp}`).filter({ visible: true }).first(),
  ).toBeVisible();
});

test('switching organizations replaces the dashboard context', async ({ page }) => {
  const stamp = await registerViaUi(page, 'browser4');

  await page.goto('/organization');
  await page
    .getByLabel(/organization name/i)
    .first()
    .fill(`Switch Org A ${stamp}`);
  await page.getByRole('button', { name: /create organization/i }).click();
  await expect(
    page.getByRole('heading', { name: new RegExp(`Switch Org A ${stamp}`) }),
  ).toBeVisible({ timeout: 20_000 });

  // Create a second organization from the same page (it becomes active),
  // then switch back to the first via the header switcher.
  await page.locator('#new-org-name').fill(`Switch Org B ${stamp}`);
  await page.getByRole('button', { name: /create organization/i }).click();
  await expect(
    page.getByRole('heading', { name: new RegExp(`Switch Org B ${stamp}`) }),
  ).toBeVisible({ timeout: 20_000 });

  const switcher = page.getByRole('combobox', { name: /active organization/i });
  const orgAValue = await switcher.evaluate((element, label) => {
    const select = element as HTMLSelectElement;
    return [...select.options].find((option) => option.textContent === label)?.value ?? '';
  }, `Switch Org A ${stamp}`);
  await switcher.selectOption(orgAValue);
  await expect(switcher).toHaveValue(orgAValue, { timeout: 20_000 });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /overview/i })).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByText(`Switch Org A ${stamp}`).filter({ visible: true }).first(),
  ).toBeVisible({
    timeout: 20_000,
  });
});
