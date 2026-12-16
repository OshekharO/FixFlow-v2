import { expect, test } from '@playwright/test';

const WIDTHS = [320, 375, 768, 1024, 1440, 1920] as const;

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const MEMBERSHIP_ID = '33333333-3333-4333-8333-333333333333';
const AUDIT_ID = '66666666-6666-4666-8666-666666666666';
const NOW = '2026-01-01T00:00:00.000Z';

/**
 * Phase 1/2 viewport evidence: the authenticated shell must render the
 * welcome + status content with no horizontal overflow at phone through
 * desktop widths. The preview server has no Worker proxy, so API calls
 * are intercepted with representative envelope responses (never sent to a
 * real backend) — including the /me probe the protected route needs.
 */
for (const width of WIDTHS) {
  test(`no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      const fulfill = (body: unknown, status = 200) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify(body),
        });
      if (url.includes('/api/v1/me')) {
        return fulfill({
          data: {
            user: {
              id: USER_ID,
              email: 'alex@example.com',
              name: 'Alex Rivera',
              emailVerified: true,
              platformRole: 'user',
              deactivated: false,
            },
            organizations: [
              {
                id: ORG_ID,
                name: 'Acme Facilities',
                slug: 'acme',
                role: 'org_admin',
                status: 'active',
              },
            ],
          },
        });
      }
      if (url.includes('/api/v1/dashboard/overview')) {
        return fulfill({
          data: {
            organization: {
              id: ORG_ID,
              name: 'Acme Facilities',
              slug: 'acme',
              status: 'active',
              createdAt: NOW,
              updatedAt: NOW,
            },
            membership: {
              id: MEMBERSHIP_ID,
              organizationId: ORG_ID,
              userId: USER_ID,
              role: 'org_admin',
              status: 'active',
              email: 'alex@example.com',
              name: 'Alex Rivera',
              joinedAt: NOW,
              createdAt: NOW,
              updatedAt: NOW,
            },
            superAdminView: false,
            memberCount: 2,
            requestCounts: { open: 2, awaitingReview: 1, inProgress: 1, resolved: 0 },
            recentActivity: [
              {
                id: AUDIT_ID,
                organizationId: ORG_ID,
                actorUserId: USER_ID,
                action: 'organization.created',
                entityType: 'organization',
                entityId: ORG_ID,
                metadata: {},
                createdAt: NOW,
              },
            ],
          },
        });
      }
      if (url.includes('/api/v1/organization')) {
        return fulfill({
          data: {
            organization: {
              id: ORG_ID,
              name: 'Acme Facilities',
              slug: 'acme',
              status: 'active',
              createdAt: NOW,
              updatedAt: NOW,
            },
            membership: {
              id: MEMBERSHIP_ID,
              organizationId: ORG_ID,
              userId: USER_ID,
              role: 'org_admin',
              status: 'active',
              email: 'alex@example.com',
              name: 'Alex Rivera',
              joinedAt: NOW,
              createdAt: NOW,
              updatedAt: NOW,
            },
            permissions: [
              'organization.read',
              'organization.settings.manage',
              'organization.members.read',
              'organization.audit.view',
              'requests.view',
              'work_orders.view',
              'technicians.view',
              'assets.view',
              'schedules.manage',
              'analytics.view',
            ],
            superAdminView: false,
          },
        });
      }
      if (url.includes('/api/v1/health')) {
        return fulfill({
          data: { status: 'ok', service: 'FixFlow API', version: '0.1.0', timestamp: NOW },
        });
      }
      if (url.includes('/api/v1/ready')) {
        return fulfill(
          {
            data: {
              status: 'not_ready',
              service: 'FixFlow API',
              version: '0.1.0',
              timestamp: NOW,
              checks: { database: 'not_configured', storage: 'not_configured' },
            },
          },
          503,
        );
      }
      return fulfill({}, 404);
    });

    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /overview/i })).toBeVisible();
    await expect(page.getByText(/persisted membership records/i)).toBeVisible();

    const overflow = await page.evaluate(() => {
      const doc = document.documentElement;
      return {
        scrollWidth: doc.scrollWidth,
        clientWidth: doc.clientWidth,
      };
    });
    expect(
      overflow.scrollWidth,
      `scrollWidth ${overflow.scrollWidth} should fit clientWidth ${overflow.clientWidth} at ${width}px`,
    ).toBeLessThanOrEqual(overflow.clientWidth + 1);

    await page.screenshot({ path: `test-results/viewports/width-${width}.png`, fullPage: true });
  });
}
