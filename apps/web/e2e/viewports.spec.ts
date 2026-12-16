import { expect, test } from '@playwright/test';

const WIDTHS = [320, 375, 768, 1024, 1440, 1920] as const;

/**
 * Phase 1 viewport evidence: the shell must render the welcome + status
 * content with no horizontal overflow at phone through desktop widths.
 * API calls fail in preview (no Worker proxy) — cards must show their
 * error states without breaking layout, which is part of the check.
 */
for (const width of WIDTHS) {
  test(`no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /welcome to fixflow/i })).toBeVisible();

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
