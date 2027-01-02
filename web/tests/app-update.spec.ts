import { expect, test, type Page } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { withOpenWorkout } from './openWorkout';
import { openSettingsSection } from './settingsMenu';
import { signIn } from './signIn';

test('a fetched optional code chunk remains available offline without caching APIs', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const root = process.env.WORKOUT_BUILD_DIRECTORY || 'dist';
  const file = readdirSync(resolve(root, 'assets')).find(name => /^firebase-push-[^/]+\.js$/.test(name))!;
  expect(file).toBeTruthy();
  const path = `/assets/${file}`;
  const online = await page.evaluate(async path => (await fetch(path)).text(), path);
  await expect.poll(() => page.evaluate(async path => Boolean(await (await caches.open('workout-static-assets-v1')).match(path)), path)).toBe(true);
  await context.setOffline(true);
  try {
    expect(await page.evaluate(async path => (await fetch(path)).text(), path)).toBe(online);
  } finally { await context.setOffline(false); }
  const paths = await page.evaluate(async () => {
    const keys = await caches.keys();
    return (await Promise.all(keys.map(async key => (await (await caches.open(key)).keys()).map(request => new URL(request.url).pathname)))).flat();
  });
  expect(paths.some(path => path.startsWith('/api/'))).toBe(false);
});

/** A new deployment as an open page meets it: another worker for the same pages, waiting its turn. */
async function newVersionArrives(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    await navigator.serviceWorker.register(`/sw.js?update-test=${Date.now()}`, { scope: '/' });
  });
}

const update = (page: Page) => page.locator('.topbar').getByRole('button', { name: 'Update app', exact: true });

test('Update activates the waiting version and navigates the current tab', { tag: '@phone' }, async ({ page }) => {
  await page.goto('/');
  await newVersionArrives(page);
  await expect(update(page)).toBeVisible();
  await Promise.all([page.waitForEvent('framenavigated', frame => frame === page.mainFrame()), update(page).click()]);
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '')).toContain('/sw.js');
  await expect(page.getByRole('button', { name: 'Updating app', exact: true })).toHaveCount(0);
});

/** Where the page's own title and first card are, and what the top bar is made of. */
const measure = (page: Page) => page.evaluate(() => {
  const box = (element: Element | Range | null | undefined) => {
    const { left, right, top, bottom, width, height } = element?.getBoundingClientRect() ?? new DOMRect();
    return { left, right, top, bottom, width, height };
  };
  const main = document.querySelector('main')!;
  const brand = document.querySelector('.mobile-brand')!;
  const name = document.createRange();
  name.selectNodeContents([...brand.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!);
  const pill = document.querySelector('.update-button > span');
  const at = box(pill);
  return {
    page: [box(main.querySelector('h1')), box(main.querySelector('.next-workout-hero'))],
    contentRight: box(main).right - Number.parseFloat(getComputedStyle(main).paddingRight),
    sideways: document.documentElement.scrollWidth - innerWidth,
    button: box(document.querySelector('.update-button')), pill: at,
    pressable: Boolean(pill?.contains(document.elementFromPoint((at.left + at.right) / 2, (at.top + at.bottom) / 2))),
    mark: box(brand.querySelector('img')), brand: box(brand), name: box(name),
    icons: [...document.querySelectorAll('.topbar .settings-icon')].map(box).filter(icon => icon.width > 0)
  };
});

/** The same, once the page has stopped changing for a new width. */
async function settledPage(page: Page) {
  let last = '';
  await expect.poll(async () => {
    const now = JSON.stringify((await measure(page)).page);
    const same = now === last;
    last = now;
    return same;
  }).toBe(true);
  return JSON.parse(last) as unknown;
}

test('a waiting version takes no room from the page and fits the top bar at every width', async ({ page }) => {
  await signIn(page);
  await expect(page.locator('.next-workout-hero')).toBeVisible();
  const widths = [320, 360, 390, 640, 768, 1024, 1280, 1440, 1920];
  const before = new Map<number, unknown>();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    before.set(width, await settledPage(page));
  }
  await newVersionArrives(page);
  await expect(update(page)).toBeVisible();

  for (const text of ['ordinary', 'larger']) {
    // A third larger than usual, as a phone set to larger text draws it.
    if (text === 'larger') await page.addStyleTag({ content: '.topbar .mobile-brand.mobile-brand { font-size: 24px; } .topbar .update-button { font-size: 18.7px !important; }' });
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const label = `${text} text at ${width}px`;
      if (text === 'ordinary') await expect.poll(async () => (await measure(page)).page, label).toEqual(before.get(width));
      const bar = await measure(page);
      expect(bar.sideways, label).toBeLessThanOrEqual(0);
      expect(bar.pressable, label).toBe(true);
      expect(bar.button.height, label).toBeGreaterThanOrEqual(44);
      expect(bar.pill.top, label).toBeGreaterThanOrEqual(2);
      expect(bar.pill.bottom, label).toBeLessThan(bar.page[0].top);
      if (width >= 640) { expect(Math.abs(bar.pill.right - bar.contentRight), label).toBeLessThan(1); continue; }
      // On a phone the mark, the update, Ask AI and Settings share one row, each in reach.
      const [askAi, settings] = bar.icons;
      expect(bar.icons, label).toHaveLength(2);
      expect(bar.mark.left, label).toBeGreaterThanOrEqual(12);
      expect(bar.mark.width, label).toBe(26);
      expect(Math.abs((bar.mark.top + bar.mark.bottom) - (bar.pill.top + bar.pill.bottom)), label).toBeLessThan(2);
      expect(bar.brand.right, label).toBeLessThanOrEqual(bar.button.left - 7);
      expect(bar.button.right, label).toBeLessThanOrEqual(askAi.left);
      expect(settings.right, label).toBeLessThanOrEqual(width - 11);
      // The name is there in full, or wrapped out of sight: never cut.
      if (bar.name.top < bar.brand.bottom) expect(bar.name.right, label).toBeLessThanOrEqual(bar.brand.right + 1);
      if (text === 'ordinary' && width >= 360) expect(bar.name.top, label).toBeLessThan(bar.brand.bottom);
    }
  }
});

test('a waiting version gives way while the server cannot be reached', { tag: '@phone' }, async ({ page, context }) => {
  await signIn(page);
  await newVersionArrives(page);
  await expect(update(page)).toBeVisible();
  await context.setOffline(true);
  try {
    await expect(page.getByRole('button', { name: 'Offline. Try again', exact: true })).toBeVisible();
    await expect(update(page)).toHaveCount(0);
  } finally { await context.setOffline(false); }
  await expect(update(page)).toBeVisible({ timeout: 25000 });
});

test('a waiting version is not offered over a program being built or a token being named', async ({ page }) => {
  await signIn(page);
  await newVersionArrives(page);
  await expect(update(page)).toBeVisible();

  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Workouts', exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: 'New program', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Build a program', exact: true })).toBeVisible();
  await expect(update(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to workouts', exact: true }).click();
  await expect(update(page)).toBeVisible();

  await openSettingsSection(page, 'Connected apps');
  await page.getByRole('button', { name: 'Manage tokens', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Token name' });
  const another = page.getByRole('button', { name: 'New token', exact: true });
  await expect(name.or(another)).toBeVisible();
  if (await another.isVisible()) await another.click();
  await name.fill('Half a name');
  await expect(update(page)).toHaveCount(0);
  await name.fill('');
  await expect(update(page)).toBeVisible();
});

test('a waiting version is not offered while a workout is open', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ workout }) => {
    await newVersionArrives(page);
    await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting))).toBe(true);
    const sheet = page.getByRole('dialog', { name: workout, exact: true });
    await sheet.getByRole('button', { name: 'Minimize workout', exact: true }).click();
    const resume = page.getByRole('button', { name: /^Resume/ }).first();
    await expect(resume).toBeVisible();
    await expect(update(page)).toHaveCount(0);

    await resume.click();
    await sheet.getByRole('button', { name: 'Workout options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Discard workout', exact: true }).click();
    await page.getByRole('dialog', { name: 'Discard this workout?', exact: true }).getByRole('button', { name: 'Discard workout', exact: true }).click();
    await expect(update(page)).toBeVisible();
  });
});

// A tab may remain open across a deployment. Its worker must retain the optional views even
// after the server has removed that version's hashed files.
test('the installed shell retains the primary tabs', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    const requests = await Promise.all(keys.map(async key => (await caches.open(key)).keys()));
    return requests.flat().map(request => new URL(request.url).pathname);
  });
  for (const chunk of ['Settings', 'Programs', 'MuscleBalanceView']) {
    expect(cached.some(path => path.startsWith(`/assets/${chunk}-`) && path.endsWith('.js')), chunk).toBe(true);
  }
});
