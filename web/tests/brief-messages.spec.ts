import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';
import { saveGymAs } from './saveGymAs';

// The rest of the suite turns motion off, and a message leaves with one.
test.use({ serviceWorkers: 'block', reducedMotion: 'no-preference' });
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

/** Where the message rests, beside what it has to keep clear of. */
const places = (page: Page) => page.locator('.toast').evaluate(async toast => {
  // Its way in only: its way out is an animation too, already set for when its time is up.
  const arriving = toast.getAnimations().filter(animation => !animation.effect!.getTiming().delay);
  await Promise.all(arriving.map(animation => animation.finished));
  const box = (selector: string) => {
    const { left, right, top, bottom, width } = document.querySelector(selector)!.getBoundingClientRect();
    return { left, right, top, bottom, width };
  };
  return { toast: box('.toast'), words: box('.toast > span'), bar: box('.topbar'), main: box('main'), dock: box('.bottom-nav') };
});

test('a brief message comes in under the top bar on phones and tablets, and at the foot of a wide window', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings/gyms');
  // As long as a gym's name can be, with nowhere to break it.
  const name = 'W'.repeat(60);
  for (const width of [320, 390, 768, 1023, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await saveGymAs(page, name);
    await expect(page.locator('.toast')).toHaveText(`${name} saved.`);
    const at = await places(page);
    const label = `${width}px`;
    expect(at.words.right, label).toBeLessThanOrEqual(at.toast.right - 12);
    expect(at.toast.right, label).toBeLessThanOrEqual(width - 14);
    if (width >= 1024) {
      expect(at.toast.bottom, label).toBeLessThanOrEqual(880);
      expect(at.toast.top, label).toBeGreaterThan(600);
    } else {
      expect(at.toast.top, label).toBeGreaterThanOrEqual(at.bar.bottom + 4);
      expect(at.toast.bottom, label).toBeLessThan(200);
      expect(at.toast.left, label).toBeGreaterThanOrEqual(at.main.left + 14);
      expect(Math.abs((at.toast.left + at.toast.right) - (at.main.left + at.main.right)), label).toBeLessThan(2);
      if (width < 640) expect(at.toast.bottom, label).toBeLessThan(at.dock.top);
    }

    // It need not be waited out.
    await page.locator('.toast').click();
    await expect(page.locator('.toast')).toHaveCount(0, { timeout: 1500 });
  }
});
