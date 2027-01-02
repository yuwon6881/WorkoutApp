import { expect, test, type CDPSession, type Page } from '@playwright/test';

/// How the app moves under a finger, in a real browser: a page pulled down to refresh, a message that
/// leaves by itself, and nothing moving at all for people who asked for less motion.
test.use({ serviceWorkers: 'block' });

/** As `display-mode: standalone` cannot be emulated, the way an iPhone says the app is installed. */
const asInstalled = (page: Page) => page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));

const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });

async function slide(page: Page, cdp: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }) {
  await touch(cdp, 'touchStart', from);
  for (let step = 1; step <= 10; step++) {
    await touch(cdp, 'touchMove', { x: from.x + (to.x - from.x) * step / 10, y: from.y + (to.y - from.y) * step / 10 });
    await page.waitForTimeout(12);
  }
}

test.describe('with motion', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('pulling a page down moves it without laying it out again, and letting go refreshes it', async ({ page }) => {
    await asInstalled(page);
    await page.goto('/');
    await expect(page.locator('.nw-hero, .panel').first()).toBeVisible();
    await expect(page.locator('.pull-refresh')).toBeAttached();
    const cdp = await page.context().newCDPSession(page);
    const shift = () => page.locator('.workspace').evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform).m42);
    const place = () => page.locator('main').evaluate(element => element.offsetTop);
    const at = { x: 200, y: 260 };
    const before = await place();

    // A swipe across the page is not a pull.
    await slide(page, cdp, at, { x: at.x + 140, y: at.y + 60 });
    expect(await shift()).toBe(0);
    await touch(cdp, 'touchEnd');

    // One let go too early only springs back.
    await slide(page, cdp, at, { x: at.x, y: at.y + 90 });
    expect(await shift()).toBeCloseTo(41, 0);
    expect(await place(), 'nothing on the page is laid out again').toBe(before);
    await touch(cdp, 'touchEnd');
    await expect.poll(shift).toBe(0);
    await expect(page.locator('.pull-refresh')).toHaveAttribute('data-stage', 'away');

    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/**', async route => { await held; await route.continue(); });
    await slide(page, cdp, at, { x: at.x, y: at.y + 200 });
    const pulled = await shift();
    expect(pulled).toBeGreaterThan(72);
    expect(pulled).toBeLessThan(120);
    await touch(cdp, 'touchEnd');
    await expect(page.getByRole('status', { name: 'Refreshing' })).toBeVisible();
    await expect.poll(shift).toBe(0);
    expect(await place()).toBe(before + 48);
    release();
    await expect(page.locator('.pull-refresh')).toHaveAttribute('data-stage', 'away', { timeout: 15000 });
    expect(await place()).toBe(before);
    await page.unroute('**/api/**');
  });

  test('a pull the phone cuts off, as a locked screen does, lets the page go back', async ({ page }) => {
    await asInstalled(page);
    await page.goto('/');
    await expect(page.locator('.nw-hero, .panel').first()).toBeVisible();
    await expect(page.locator('.pull-refresh')).toBeAttached();
    const cdp = await page.context().newCDPSession(page);
    const shift = () => page.locator('.workspace').evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform).m42);
    await slide(page, cdp, { x: 200, y: 260 }, { x: 200, y: 350 });
    expect(await shift()).toBeGreaterThan(30);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(shift).toBe(0);
    await expect(page.locator('.pull-refresh')).toHaveAttribute('data-stage', 'away');
  });
});

test('nothing moves for people who asked for less motion, the dimmed page behind a dialog included', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Ask AI', exact: true }).first().tap();
  await expect(page.getByRole('dialog').first()).toBeVisible();
  const moving = await page.evaluate(() => document.getAnimations().map(animation =>
    `${(animation as CSSAnimation).animationName ?? 'script'} on ${(animation.effect as KeyframeEffect).target?.className}${(animation.effect as KeyframeEffect).pseudoElement ?? ''}`));
  expect(moving).toEqual([]);
});
