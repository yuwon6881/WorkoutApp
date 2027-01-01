import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { signIn } from './signIn';

// The rest of the suite turns motion off, and motion is what this file is about.
test.use({ serviceWorkers: 'block', reducedMotion: 'no-preference' });

type Started = { name: string; on: string; waiting: boolean };

/// Notes every entrance animation the page starts, and whether it moved something still loading.
/// The browser reports each start, so a slow machine that skips the frames in between misses nothing.
async function recordEntrances(page: Page) {
  await page.addInitScript(() => {
    const started: Started[] = [];
    Object.assign(window, { started });
    document.addEventListener('animationstart', event => {
      const target = event.target as Element;
      if (event.animationName === 'skeleton-shimmer') return;
      // The start is reported a frame late. Rows that were real and are being read again by then have
      // dropped the animation with their class, so it moved nothing that was loading.
      const running = target.getAnimations().some(animation => (animation as CSSAnimation).animationName === event.animationName);
      started.push({ name: event.animationName, on: target.className.toString(),
        waiting: running && Boolean(target.closest('.app-loading, .is-placeholder') || target.querySelector('.skeleton')) });
    }, true);
  });
}

const entrances = (page: Page) => page.evaluate(() => (window as unknown as { started: Started[] }).started);

/// Holds matching requests back until released, so a frame that is usually brief stays on screen.
async function hold(page: Page, url: RegExp) {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  await page.route(url, async route => { await ready; await route.continue(); });
  return release;
}

for (const saved of [true, false]) {
  test(`the Overview placeholder stays put when the app takes it over, ${saved ? 'with' : 'without'} a saved copy on the device`, { tag: '@phone' }, async ({ page }) => {
    await signIn(page);
    await expect(page.locator('.next-workout-hero')).toBeVisible();
    await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('workout-launch-snapshot')))).toBe(true);
    if (!saved) await page.evaluate(() => localStorage.removeItem('workout-launch-snapshot'));
    await recordEntrances(page);
    const release = await hold(page, /\/assets\/Dashboard-[^/]+\.js$/);
    try {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      // The boot shell's drawing has gone and the page's own copy of it stands in its place.
      await expect(page.locator('.view-skeleton-overview .app-loading-quick-start')).toBeVisible();
      await expect(page.locator('.app-loading-shell')).toHaveCount(0);
      // Only the longer start marks the page as coming from a placeholder; each played its own animation.
      expect(await page.evaluate(() => 'fromSkeleton' in document.documentElement.dataset)).toBe(!saved);
      await page.waitForTimeout(600);
      expect(await entrances(page)).toEqual([]);
    } finally { release(); }
    await expect(page.locator('.next-workout-hero')).toBeVisible();
  });
}

test('exercise rows still loading stay put while the rest of the next workout fades in', { tag: '@phone' }, async ({ page }, info) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const [exercise] = await (await page.request.get('/api/exercises')).json() as { id: string; name: string }[];
  const created = await page.request.post('/api/templates', { headers, data: { name: `Handoff ${info.project.name} ${Date.now()}`, focus: '', note: '',
    exercises: [{ exerciseId: exercise.id, sourceName: exercise.name, sets: [{ repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90, warmup: false }] }] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const template = await created.json() as { id: string; name: string };
  await page.route('**/api/bootstrap/launch', async route => {
    const launch = await (await route.fetch()).json();
    await route.fulfill({ json: { ...launch, activeWorkout: null, nextWorkout: { id: template.id, name: template.name, week: 1, position: 0, focus: '', exerciseCount: 1 } } });
  });
  await recordEntrances(page);
  const release = await hold(page, new RegExp(`/api/templates/${template.id}/start-preview`));
  try {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const hero = page.locator('.next-workout-hero');
    await expect(hero).toContainText(template.name);
    await expect(hero.locator('.hero-plan-skeleton-row')).toBeVisible();
    const arrivals = async (part: string) => (await entrances(page)).filter(start => start.on.split(' ').includes(part) && start.name === 'content-arrive').length;
    await expect.poll(() => arrivals('hero-head')).toBe(1);
    await page.waitForTimeout(400);
    expect((await entrances(page)).filter(start => start.waiting && start.on.includes('hero'))).toEqual([]);

    // The rows then arrive on their own: what was already written does not fade a second time.
    release();
    await expect(hero.locator('.hero-plan-name')).toHaveText(exercise.name);
    await expect.poll(() => arrivals('hero-plan')).toBe(1);
    expect(await arrivals('hero-head')).toBe(1);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
  }
});
