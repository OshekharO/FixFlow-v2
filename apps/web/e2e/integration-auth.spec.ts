import { expect, test } from '@playwright/test';

/**
 * Phase 2.1 Gate J integration flow: real browser against Vite dev (proxy)
 * + workerd smoke backend (real Better Auth + memory adapters, no API
 * interception). Run separately from viewport evidence:
 *   npm run test:e2e:integration   (playwright.integration.config.ts
 *   starts both servers; excluded from the default viewport run).
 */
test('register via UI, create organization, land on organization page', async ({ page }) => {
  const stamp = Date.now();
  await page.goto('/register');
  await page.getByLabel(/full name/i).fill('Browser Smoke');
  await page.getByLabel(/^email$/i).fill(`browser-${stamp}@example.com`);
  await page.getByLabel(/password \(at least 10/i).fill('browser-password-10');
  await page.getByLabel(/confirm password/i).fill('browser-password-10');
  await page.getByRole('button', { name: /create account/i }).click();

  await expect(page.getByRole('heading', { name: /welcome to fixflow/i })).toBeVisible({
    timeout: 20_000,
  });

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
  const stamp = Date.now();
  await page.goto('/register');
  await page.getByLabel(/full name/i).fill('Browser Smoke');
  await page.getByLabel(/^email$/i).fill(`browser2-${stamp}@example.com`);
  await page.getByLabel(/password \(at least 10/i).fill('browser-password-10');
  await page.getByLabel(/confirm password/i).fill('browser-password-10');
  await page.getByRole('button', { name: /create account/i }).click();
  await expect(page.getByRole('heading', { name: /welcome to fixflow/i })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole('button', { name: /sign out/i }).click();
  await expect(page.getByRole('heading', { name: /sign in to fixflow/i })).toBeVisible({
    timeout: 20_000,
  });
});
