import { expect, test } from '@playwright/test';

// Pixel baselines for surfaces whose appearance does not depend on account data or the date.
// The first-load skeleton is drawn while the bootstrap request is outstanding, so the request is
// held open for the capture. Update deliberately with --update-snapshots after a design change.
for (const theme of ['dark', 'light'] as const) {
  test(`first-load skeleton matches the shell in ${theme} theme`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.route('**/api/bootstrap/launch', () => new Promise(() => undefined));
    await page.addInitScript(value => { document.documentElement.dataset.theme = value; }, theme);
    // The skeleton is for a returning lifter (src/lib/signedInDevice.ts).
    await page.addInitScript(() => { localStorage.setItem('workout-signed-in', '1'); });
    await page.goto('/');
    await expect(page.locator('.app-loading-shell')).toBeVisible();
    await expect(page.locator('.app-loading .overview-hero-calendar-grid')).toBeVisible();
    await expect(page.locator('.app-loading .skeleton-stat')).toHaveCount(3);
    await page.screenshot({ path: testInfo.outputPath(`skeleton-${theme}-review.png`), animations: 'disabled' });
    await expect(page).toHaveScreenshot(`skeleton-${theme}.png`, { animations: 'disabled', threshold: 0.05, maxDiffPixelRatio: 0.01 });
  });
}

test('a device with no sign-in behind it opens on the neutral mark, not the Overview shape', async ({ page }) => {
  await page.route('**/api/bootstrap/launch', () => new Promise(() => undefined));
  await page.goto('/');
  await expect(page.locator('.app-splash')).toBeVisible();
  await expect(page.locator('.app-loading-shell')).toHaveCount(0);
});

test('the launch mark neither blinks when the app takes over nor stands beside the dumbbell that replaces it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/api/bootstrap/launch', () => new Promise(() => undefined));
  // The boot shell is up well before a phone has read the scripts.
  await page.route('**/assets/index-*.js', async route => {
    await new Promise(resolve => setTimeout(resolve, 900));
    await route.continue();
  });
  await page.addInitScript(() => {
    const frames: { screen: number; mark: number; loader: number | null }[] = [];
    Object.assign(window, { launchFrames: frames });
    const opacity = (element: Element) => Number(getComputedStyle(element).opacity);
    const watch = () => {
      const screen = document.querySelector('.app-splash');
      const loader = document.querySelector('.app-splash .lift-loader');
      if (screen) frames.push({ screen: opacity(screen), mark: opacity(screen.querySelector('img')!), loader: loader && opacity(loader) });
      requestAnimationFrame(watch);
    };
    watch();
  });
  await page.goto('/');
  await expect(page.locator('.app-splash .lift-loader')).toHaveCSS('opacity', '1');
  const frames = await page.evaluate(() => (window as unknown as { launchFrames: { screen: number; mark: number; loader: number | null }[] }).launchFrames);
  const shown = frames.findIndex(frame => frame.screen === 1);
  const takenOver = frames.findIndex(frame => frame.loader !== null);
  expect(shown).toBeGreaterThan(-1);
  expect(takenOver, 'the boot shell was up before the app took over').toBeGreaterThan(shown);
  expect(Math.min(...frames.slice(shown).map(frame => frame.screen)), 'the screen stays once shown').toBe(1);
  expect(frames.filter(frame => frame.mark > 0 && (frame.loader ?? 0) > 0), 'one dumbbell at a time').toEqual([]);
  expect(frames.at(-1)!.mark).toBe(0);
});
