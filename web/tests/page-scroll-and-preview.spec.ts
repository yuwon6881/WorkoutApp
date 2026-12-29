import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';

test.use({ serviceWorkers: 'block' });

async function scrollThumbBox(page: Page) {
  return page.evaluate(() => {
    const thumb = document.querySelector<HTMLElement>('.page-scroll-thumb')!;
    const box = thumb.getBoundingClientRect();
    const topbar = document.querySelector('.workspace > .topbar')!.getBoundingClientRect();
    const dock = document.querySelector('.bottom-nav')!.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, height: box.height, visible: thumb.dataset.visible === 'true',
      topbarBottom: topbar.bottom, dockTop: dock.top };
  });
}

test('the page scroll thumb stays visible between the top bar and the dock on every tab', async ({ page }) => {
  await signIn(page);
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-page-thumb'))).toBe(true);
  for (const path of ['/exercises', '/', '/workouts', '/muscles', '/settings']) {
    await page.goto(path);
    await page.locator('main').waitFor();
    await page.waitForTimeout(600);
    const scrolls = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight > 1);
    if (!scrolls) continue;
    await page.evaluate(() => window.scrollTo({ top: 1, behavior: 'instant' }));
    await expect.poll(async () => (await scrollThumbBox(page)).visible, { message: path }).toBe(true);
    const atTop = await scrollThumbBox(page);
    expect(atTop.top, path).toBeGreaterThanOrEqual(atTop.topbarBottom);
    expect(atTop.height, path).toBeGreaterThanOrEqual(48);

    // A page still loading grows under the thumb, so the end is scrolled to again until it holds.
    await expect(async () => {
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      await expect.poll(async () => (await scrollThumbBox(page)).bottom, { message: path, timeout: 2000 }).toBeGreaterThan(atTop.bottom);
      const atEnd = await scrollThumbBox(page);
      expect(atEnd.bottom, path).toBeLessThanOrEqual(atEnd.dockTop);
      expect(atEnd.dockTop - atEnd.bottom, path).toBeLessThan(12);
    }).toPass({ timeout: 10000 });
  }
});

test('dragging the scroll thumb jumps through a very long exercise library', async ({ page }) => {
  await signIn(page);
  await page.goto('/exercises');
  await page.locator('.exercise-card').first().waitFor();
  // A full catalog runs to tens of thousands of pixels; the browser's thumb shrank to a sliver there.
  await page.evaluate(() => { const spacer = document.createElement('div'); spacer.style.height = '60000px'; document.querySelector('main')!.append(spacer); });
  await page.evaluate(() => window.scrollTo({ top: 1, behavior: 'instant' }));
  await expect.poll(async () => (await scrollThumbBox(page)).visible).toBe(true);
  const box = await scrollThumbBox(page);
  expect(box.top).toBeGreaterThanOrEqual(box.topbarBottom);
  expect(box.height).toBeCloseTo(48, 1);
  const x = await page.evaluate(() => document.querySelector('.page-scroll-thumb')!.getBoundingClientRect().left + 22);
  const middle = (box.topbarBottom + box.dockTop) / 2;
  await page.mouse.move(x, box.top + 10);
  await page.mouse.down();
  await page.mouse.move(x, middle, { steps: 8 });
  await page.mouse.up();
  const progress = await page.evaluate(() => window.scrollY / (document.documentElement.scrollHeight - window.innerHeight));
  expect(progress).toBeGreaterThan(0.3);
  expect(progress).toBeLessThan(0.7);
});

test('the start preview draws its sets only once the planned weights are known', async ({ page }) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const active = await (await page.request.get('/api/workouts/active')).json();
  if (active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers });
  const catalog = await (await page.request.get('/api/exercises')).json();
  const bench = catalog.find((exercise: { name: string }) => exercise.name === 'Barbell bench press') ?? catalog[0];
  const set = { repMin: 5, repMax: 5, targetRpe: 8, restSeconds: 120, warmup: false };
  const name = `Percentage preview ${Date.now()}`;
  const created = await page.request.post('/api/programs', { headers, data: {
    name, workouts: [{ week: 1, name: 'Heavy day', exercises: [{ exerciseId: bench.id, sourceName: bench.name,
      sets: [{ ...set, loadText: '75%' }, { ...set, loadText: '75%' }, { ...set, loadText: '75%' }] }] }]
  } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const program = await created.json();
  const activated = await page.request.post(`/api/programs/${program.id}/active`, { headers, data: { active: true, revision: program.revision } });
  expect(activated.ok(), await activated.text()).toBeTruthy();
  let release: () => void = () => undefined;
  const answered = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/api/templates/${program.workouts[0].id}/start-preview`, async route => {
    await answered;
    // Different weights per set would split the "3 × 5" line: the case that pushed the dialog taller.
    await route.fulfill({ json: [{ templateExerciseId: program.workouts[0].exercises[0].id, sets: [0, 1, 2].map(position => (
      { position, warmup: false, weightKg: 80 + position * 2.5, resistanceMode: 'external' })) }] });
  });
  // A copy saved for an offline start has its weights already, and would be drawn at once.
  await page.route('**/api/workouts/prepare/**', route => route.fulfill({ status: 409, json: { message: 'This workout is no longer next.' } }));
  try {
    await page.goto('/workouts');
    await page.locator('.program-card').filter({ hasText: name }).getByRole('button', { name: 'View Heavy day', exact: true }).click();
    const dialog = page.locator('.day-detail-modal');
    await expect(dialog.getByRole('button', { name: 'Start workout', exact: true })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(dialog.locator('.workout-day-skeleton-card').first()).toBeVisible();
    await expect(dialog.locator('.readonly-exercise:not(.workout-day-skeleton-card)')).toHaveCount(0);
    release();
    await expect(dialog.locator('.readonly-set-load')).toHaveCount(3);
    await expect(dialog.locator('.readonly-set-load').first()).toHaveText('at 80 kg');
    await expect(dialog.locator('.readonly-exercise-rest')).toHaveText('Rest 2m');
  } finally {
    release();
    await page.request.delete(`/api/programs/${program.id}`, { headers });
  }
});
