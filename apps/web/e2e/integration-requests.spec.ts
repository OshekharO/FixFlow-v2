import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Phase 4 browser integration: real Vite SPA against the workerd smoke
 * backend (real Better Auth + memory stores, no API interception).
 * Three browser contexts exercise the genuine persisted lifecycle:
 * requester creates -> manager reviews/approves/assigns (with an
 * internal note the requester cannot see) -> technician begins and
 * resolves work -> manager verifies and closes. Extra memberships are
 * seeded through the harness-only /__smoke/seed-membership seam.
 */

async function registerViaUi(page: Page, name: string, emailPrefix: string) {
  const stamp = Date.now();
  await page.goto('/register');
  await page.getByLabel(/full name/i).fill(name);
  await page.getByLabel(/^email$/i).fill(`${emailPrefix}-${stamp}@example.com`);
  await page.getByLabel(/password \(at least 10/i).fill('browser-password-10');
  await page.getByLabel(/confirm password/i).fill('browser-password-10');
  await page.getByRole('button', { name: /create account/i }).click();
  await expect(page.getByRole('heading', { name: /overview/i })).toBeVisible({
    timeout: 20_000,
  });
  return stamp;
}

async function meId(page: Page): Promise<{ userId: string; organizationId: string | null }> {
  return page.evaluate(async () => {
    const res = await fetch('/api/v1/me');
    const body = (await res.json()) as {
      data: { user: { id: string }; organizations: Array<{ id: string }> };
    };
    return {
      userId: body.data.user.id,
      organizationId: body.data.organizations[0]?.id ?? null,
    };
  });
}

async function seedMembership(
  request: APIRequestContext,
  organizationId: string,
  userId: string,
  role: 'technician' | 'requester',
) {
  const res = await request.post('http://localhost:8787/__smoke/seed-membership', {
    data: { organizationId, userId, role },
  });
  expect(res.status(), await res.text()).toBe(201);
}

test('multi-role maintenance request lifecycle in a real browser', async ({ browser, request }) => {
  const stamp = Date.now();
  const internalNote = `Internal diagnosis note ${stamp}`;

  // --- Manager (org admin) registers and creates the organization. ---
  const managerContext = await browser.newContext();
  const manager = await managerContext.newPage();
  await registerViaUi(manager, 'Marta Manager', 'phase4-manager');
  await manager.goto('/organization');
  await manager
    .getByLabel(/organization name/i)
    .first()
    .fill(`Phase4 Org ${stamp}`);
  await manager.getByRole('button', { name: /create organization/i }).click();
  await expect(
    manager.getByRole('heading', { name: new RegExp(`Phase4 Org ${stamp}`) }),
  ).toBeVisible({ timeout: 20_000 });
  const { organizationId } = await meId(manager);
  expect(organizationId).toBeTruthy();

  // --- Technician + requester register, then join via the smoke seam. ---
  const techContext = await browser.newContext();
  const technician = await techContext.newPage();
  await registerViaUi(technician, 'Tom Technician', 'phase4-tech');
  const techMe = await meId(technician);
  await seedMembership(request, organizationId!, techMe.userId, 'technician');

  const requesterContext = await browser.newContext();
  const requester = await requesterContext.newPage();
  await registerViaUi(requester, 'Rae Requester', 'phase4-requester');
  const requesterMe = await meId(requester);
  await seedMembership(request, organizationId!, requesterMe.userId, 'requester');

  // --- Requester creates the request through the real form. ---
  await requester.goto('/requests/new');
  await requester.getByLabel('Title').fill(`Leaky valve ${stamp}`);
  await requester
    .getByLabel('Description')
    .fill('The basement valve drips steadily and needs attention.');
  await requester.getByRole('button', { name: 'Submit request' }).click();
  await expect(requester.getByText('REQ-000001')).toBeVisible({ timeout: 20_000 });
  const detailUrl = requester.url();
  expect(detailUrl).toMatch(/\/requests\/[0-9a-f-]{36}$/);
  await expect(
    requester.getByRole('heading', { name: new RegExp(`Leaky valve ${stamp}`) }),
  ).toBeVisible();

  // --- Manager reviews, approves, assigns the technician. ---
  await manager.goto('/requests');
  await expect(manager.getByText(`Leaky valve ${stamp}`)).toBeVisible({ timeout: 20_000 });
  await manager
    .getByRole('link')
    .filter({ hasText: `Leaky valve ${stamp}` })
    .first()
    .click();
  await expect(manager.getByRole('button', { name: 'Start review' })).toBeVisible({
    timeout: 20_000,
  });
  await manager.getByRole('button', { name: 'Start review' }).click();
  await expect(manager.getByText('Under review').first()).toBeVisible({ timeout: 20_000 });

  await manager.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(manager.getByText('Approved').first()).toBeVisible({ timeout: 20_000 });

  await manager.getByLabel('Assignee').selectOption({ label: 'Tom Technician' });
  await manager.getByRole('button', { name: 'Assign', exact: true }).click();
  await expect(manager.getByText('Tom Technician').first()).toBeVisible({ timeout: 20_000 });

  // --- Comments: requester posts publicly; manager adds an internal note. ---
  await requester.goto(detailUrl);
  await expect(requester.getByText('Tom Technician').first()).toBeVisible({ timeout: 20_000 });
  await requester.getByLabel('Add a comment').fill('Thanks — access is via the side gate.');
  await requester.getByRole('button', { name: 'Post comment' }).click();
  await expect(requester.getByText('access is via the side gate').first()).toBeVisible({
    timeout: 20_000,
  });

  await manager.goto(detailUrl);
  await manager.getByLabel('Add a comment').fill(internalNote);
  await manager.getByLabel('Visibility').selectOption('internal');
  await manager.getByRole('button', { name: 'Post comment' }).click();
  await expect(manager.getByText(internalNote).first()).toBeVisible({ timeout: 20_000 });

  // --- Technician begins work and resolves it. ---
  await technician.goto(detailUrl);
  await expect(technician.getByText('Approved').first()).toBeVisible({ timeout: 20_000 });
  await expect(technician.getByText(internalNote)).toHaveCount(0);
  await technician.getByRole('button', { name: 'Begin work' }).click();
  await expect(technician.getByText('In progress').first()).toBeVisible({ timeout: 20_000 });
  await technician.getByRole('button', { name: 'Mark resolved' }).click();
  await expect(technician.getByText('Awaiting verification').first()).toBeVisible({
    timeout: 20_000,
  });

  // --- Requester still cannot see the manager's internal note. ---
  await requester.goto(detailUrl);
  await expect(requester.getByText('Awaiting verification').first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(requester.getByText(internalNote)).toHaveCount(0);
  await expect(requester.getByText('access is via the side gate').first()).toBeVisible();

  // --- Manager verifies and closes; terminal state offers no actions. ---
  await manager.goto(detailUrl);
  await expect(manager.getByText('Awaiting verification').first()).toBeVisible({
    timeout: 20_000,
  });
  await manager.getByRole('button', { name: 'Verify and close' }).click();
  await expect(manager.getByText('Verified closed').first()).toBeVisible({ timeout: 20_000 });
  await expect(manager.getByRole('heading', { name: /available actions/i })).toHaveCount(0);

  // --- Dashboard reflects the persisted count for the manager. ---
  await manager.goto('/');
  await expect(manager.getByRole('heading', { name: /overview/i })).toBeVisible({
    timeout: 20_000,
  });
  await expect(manager.getByText('Resolved').first()).toBeVisible({ timeout: 20_000 });

  await managerContext.close();
  await techContext.close();
  await requesterContext.close();
});
