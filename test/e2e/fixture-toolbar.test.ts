import { expect, test } from '@playwright/test';

test('fixture reviews follow index order and preserve independent results and comments', async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).origin === 'http://localhost:3008'
    ? route.continue() : route.abort());
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('ov25-test-show-toolbar', '1');
    localStorage.setItem('ov25-test-checklist', JSON.stringify({
      'inline-sticky-desktop-fixed-header': { mobile: true, comment: 'Check header' },
    }));
  });
  await page.goto('/tests/inline-sticky-desktop-fixed-header.html?productId=1313');
  const bar = page.getByRole('navigation', { name: 'Fixture review' });
  const mobile = bar.getByRole('button', { name: 'mobile pass' });
  const desktop = bar.getByRole('button', { name: 'desktop fail' });
  await expect(mobile).toHaveAttribute('aria-pressed', 'true');
  await desktop.click();
  await bar.getByLabel('Next fixture').click();
  await expect(page).toHaveURL(/fixed-header\.html\?fallback=body-layer/);
  await expect(desktop).toHaveAttribute('aria-pressed', 'false');
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(bar).toBeInViewport({ ratio: 1 });
  await bar.getByLabel('Minimize test toolbar').click();
  await page.reload();
  await expect(mobile).toBeHidden();
  await bar.getByLabel('Expand test toolbar').click();
  await bar.getByLabel('Previous fixture').click();
  await expect(desktop).toHaveAttribute('aria-pressed', 'true');
  await mobile.click();
  await bar.getByLabel('Test index').click();
  const row = page.locator('[data-id="inline-sticky-desktop-fixed-header"]');
  await expect(row.locator('.cb-desktop')).toHaveAttribute('data-state', 'fail');
  await expect(row.locator('.cb-mobile')).toHaveAttribute('data-state', '');
  await expect(row.locator('textarea')).toHaveValue('Check header');
});
