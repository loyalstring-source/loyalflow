import { test, expect } from 'playwright/test';
import { login, SUPPORT_IC } from './helpers.ts';

test('phone: Today page fits the screen, check-in works, bottom tabs navigate', async ({ page, context }) => {
  await context.grantPermissions(['geolocation', 'camera']);
  await context.setGeolocation({ latitude: 18.52, longitude: 73.85 });
  await login(page, SUPPORT_IC);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  const viewport = page.viewportSize()!.width;
  expect(width).toBeLessThanOrEqual(viewport + 1);
  const checkIn = page.getByRole('button', { name: /Check in for today/ });
  if (await checkIn.count()) {
    await checkIn.click();
    // the punch window: the camera starts, the position is found, one button takes the photo and punches in
    await expect(page.locator('[data-gps-status]')).toContainText('Location found');
    await expect(page.locator('[data-camera-note]')).toContainText('Look at the camera');
    await page.getByRole('button', { name: 'Take photo and punch in' }).click();
    await expect(page.locator('.toast')).toContainText('Checked in');
    await page.waitForLoadState('networkidle');
  }
  await expect(page.getByText(/In at \d\d:\d\d/)).toBeVisible();
  await expect(page.locator('.mobile-nav')).toBeVisible();
  await page.locator('.mobile-nav a', { hasText: 'Service desk' }).click();
  await expect(page.locator('h1')).toHaveText('Service desk');
  // once checked in, the middle of the bar offers Check out and opens the same punch window
  await expect(page.locator('.mobile-nav .mn-punch')).toHaveText(/Check out/);
  await page.locator('.mobile-nav .mn-punch').click();
  await expect(page.getByRole('button', { name: /punch out/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/waiting');
  await expect(page.locator('.mobile-nav a.active')).toHaveText(/Waiting/);
  const manifest = await page.request.get('/manifest.webmanifest');
  expect(manifest.ok()).toBeTruthy();
  expect((await manifest.json()).display).toBe('standalone');
});
