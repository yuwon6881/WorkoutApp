import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';

// The rest of the suite turns motion off, and motion is what this file is about.
test.use({ serviceWorkers: 'block', reducedMotion: 'no-preference' });
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

/** Each page's own name for itself, where the navigation calls it something shorter. */
const HEADING: Record<string, string> = { Muscles: 'Muscle coverage' };
const heading = (page: Page, name: string) => page.getByRole('heading', { name: HEADING[name] ?? name, exact: true, level: 1 });

/** Opens every page once, so the code of each is here and none of them leaves as a placeholder. */
async function visitAll(page: Page) {
  for (const name of ['Workouts', 'Muscles', 'Exercises', 'Overview']) {
    await nav(page, name).click();
    await expect(heading(page, name)).toBeVisible();
    await expect(page.locator('.motion-scene .skeleton')).toHaveCount(0);
    await settled(page);
  }
}

const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).filter({ visible: true });
const settled = (page: Page) => expect(page.locator('.motion-leaving, main[data-page-moving]')).toHaveCount(0);

/** Presses a page's button and reads what the very next frame is made of, whatever the machine's speed. */
const press = (page: Page, name: string) => nav(page, name).evaluate(async button => {
  (button as HTMLElement).click();
  await new Promise(resolve => setTimeout(resolve, 0));
  const pages = [...document.querySelectorAll('.motion-scene')];
  const leaving = [...document.querySelectorAll('.motion-leaving')];
  const from = (element: Element | undefined) => (element?.getAnimations()[0]?.effect as KeyframeEffect | undefined)?.getKeyframes()[0];
  return {
    pages: pages.map(scene => scene.querySelector('h1')?.textContent), from: String(from(pages[0])?.transform ?? ''), opacity: getComputedStyle(pages[0]).opacity,
    leaving: leaving.map(scene => scene.querySelector('h1')?.textContent), hidden: leaving.every(scene => scene.getAttribute('aria-hidden') === 'true'),
    focused: document.activeElement?.textContent, sideways: document.documentElement.scrollWidth > innerWidth
  };
});

test('a page comes in from its side of the navigation over the one it replaces', { tag: '@phone' }, async ({ page }, info) => {
  await signIn(page);
  await visitAll(page);
  const axis = info.project.name === 'mobile' ? 'translateX' : 'translateY';
  const later = await press(page, 'Muscles');
  expect(later).toEqual({ pages: ['Muscle coverage'], from: expect.stringMatching(new RegExp(`^${axis}\\(\\d`)), opacity: '1',
    leaving: ['Overview'], hidden: true, focused: 'Muscle coverage', sideways: false });
  await settled(page);
  const earlier = await press(page, 'Workouts');
  expect(earlier.from).toMatch(new RegExp(`^${axis}\\(-`));
  expect(earlier.leaving).toEqual(['Muscle coverage']);
  await settled(page);

  // Pressed faster than a page can leave, the last one pressed is the one that stays.
  await press(page, 'Exercises');
  const hurried = await press(page, 'Overview');
  expect(hurried.pages).toEqual(['Overview']);
  expect(hurried.leaving).toEqual(['Exercises']);
  const back = await press(page, 'Exercises');
  expect(back.pages).toEqual(['Exercises']);
  await settled(page);
  await expect(page.locator('.motion-scene')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Exercises');
});

test('with less motion asked for, a page simply takes the other one\'s place', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  await visitAll(page);
  const opened = await press(page, 'Workouts');
  expect(opened).toMatchObject({ pages: ['Workouts'], from: '', leaving: [], focused: 'Workouts' });
});

test('a page opens at its top, and Back returns to where it was left', { tag: '@phone' }, async ({ page }) => {
  await signIn(page);
  const catalog = await (await page.request.get('/api/exercises')).json() as { id: string; slug: string; name: string; aliases: string[] }[];
  const more = Array.from({ length: 90 }, (_, index) => ({ ...catalog[0], id: `00000000-0000-4000-9000-${String(index).padStart(12, '0')}`,
    slug: `made-up-${index}`, name: `Made up lift ${String(index).padStart(3, '0')}`, aliases: [] }));
  await page.route('**/api/exercises', route => route.fulfill({ json: [...catalog, ...more] }));
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 480 });
  await page.goto('/');
  await nav(page, 'Exercises').click();
  await expect(page.locator('.motion-scene .exercise-card').nth(catalog.length + more.length - 1)).toBeAttached();
  await settled(page);
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }));
  const left = await page.evaluate(() => window.scrollY);
  expect(left).toBeGreaterThan(200);

  await nav(page, 'Muscles').click();
  await expect(heading(page, 'Muscles')).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.goBack();
  await expect(heading(page, 'Exercises')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(left);

  await nav(page, 'Muscles').click();
  await nav(page, 'Exercises').click();
  await expect(heading(page, 'Exercises')).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
