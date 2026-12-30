import { expect, test, type Locator, type Page } from '@playwright/test';
import { signIn } from './signIn';

test.use({ serviceWorkers: 'block' });
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

const SESSION = '00000000-0000-4000-8000-000000000051';
/** Short enough that both dialogs fill the window and scroll, whatever they hold. */
const SHORT = 480;

/** Opens today's finished workout, a bench press and a squat, from the calendar. */
async function openFinishedWorkout(page: Page) {
  const today = new Date();
  const day = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  await signIn(page);
  const catalog = await (await page.request.get('/api/exercises')).json() as { id: string; slug: string; name: string }[];
  const exercise = (slug: string, position: number) => {
    const { id, name } = catalog.find(row => row.slug === slug)!;
    return { id: `row-${position}`, exerciseId: id, name, position, note: '', prescription: [], sequenceGroup: '', substitutions: [], progression: null,
      sets: [0, 1, 2].map(index => ({ id: `set-${position}-${index}`, position: index, reps: 8, weightKg: 80, rir: '2', rpe: 8, warmup: false, done: true })) };
  };
  await page.route('**/api/workouts/activity?*', route => route.fulfill({ json: [{ id: SESSION, name: 'Full body', status: 'completed', date: day }] }));
  await page.route(`**/api/workouts/${SESSION}`, route => route.fulfill({ json: {
    id: SESSION, name: 'Full body', active: false, revision: 1, startedAt: `${day}T08:00:00.000Z`, finishedAt: `${day}T09:00:00.000Z`,
    pausedAt: null, pausedSeconds: 0, note: '', volumeKg: 3840, completedSets: 6, warmupSets: 0,
    exercises: [exercise('bench-press', 0), exercise('back-squat', 1)]
  } }));
  await page.goto('/');
  await page.getByRole('button', { name: `${today.toDateString()}, workout completed, today`, exact: true }).click();
  return page.getByRole('dialog', { name: 'Full body', exact: true });
}

/** Where a dialog is drawn, and whether its scrim is the lighter one of a dialog over another. */
const place = (dialog: Locator) => dialog.evaluate(node => {
  const box = node.getBoundingClientRect();
  return { top: Math.round(box.top), width: Math.round(box.width), behind: node.dataset.behind ?? null, over: 'over' in node.dataset };
});

test('pressing a muscle in a finished workout finds the exercises that trained it', { tag: '@phone' }, async ({ page }) => {
  const workout = await openFinishedWorkout(page);
  const chest = workout.getByRole('button', { name: 'Chest, 3 logged sets', exact: true }).first();
  const rows = workout.locator('.session-exercise');
  await expect(rows).toHaveCount(2);
  await chest.click();
  await expect(workout.getByRole('status').filter({ hasText: '1 of 2 trains Chest' })).toBeVisible();
  await expect(rows.nth(0)).not.toHaveClass(/exercise-dimmed/);
  await expect(rows.nth(1)).toHaveClass(/exercise-dimmed/);
  await workout.getByRole('button', { name: 'Chest, 3 logged sets, selected', exact: true }).first().click();
  await expect(rows.nth(1)).not.toHaveClass(/exercise-dimmed/);
});

test('a dialog opened over another leaves the one behind showing, and gives it back when closed', { tag: '@phone' }, async ({ page }, info) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: SHORT });
  const workout = await openFinishedWorkout(page);
  await expect(workout.locator('.session-exercise')).toHaveCount(2);
  const alone = await place(workout);
  expect(alone).toMatchObject({ behind: null, over: false });

  await workout.getByRole('button', { name: 'View Barbell bench press details', exact: true }).click();
  const exercise = page.getByRole('dialog', { name: 'Barbell bench press', exact: true });
  await expect(exercise.getByRole('region', { name: 'Muscles worked', exact: true })).toBeVisible();
  // Its content may still be arriving, so the edge is read until it settles.
  await expect.poll(async () => {
    const [front, behind] = [await place(exercise), await place(workout)];
    return { edge: front.top - behind.top, narrower: behind.width < front.width, behind: behind.behind };
  }).toEqual({ edge: 10, narrower: true, behind: 'stepped' });
  expect(await place(exercise)).toMatchObject({ behind: null, over: true });
  await page.screenshot({ path: info.outputPath('stack.png') });

  await page.keyboard.press('Escape');
  await expect(exercise).toHaveCount(0);
  await expect.poll(() => place(workout)).toEqual(alone);
});

test('the coloured band of an exercise reaches the scrollbar and leaves with the band', { tag: '@phone' }, async ({ page }) => {
  // Shorter still, so an exercise with nothing logged can scroll its band right out.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 340 });
  const workout = await openFinishedWorkout(page);
  await workout.getByRole('button', { name: 'View Barbell bench press details', exact: true }).click();
  const exercise = page.getByRole('dialog', { name: 'Barbell bench press', exact: true });
  const band = () => exercise.evaluate(node => {
    const [header, hero] = [node.querySelector<HTMLElement>(':scope > header')!, node.querySelector<HTMLElement>('.exercise-hero')!];
    const inside = node.getBoundingClientRect().top + node.clientTop;
    const end = Math.max(header.getBoundingClientRect().bottom, hero.getBoundingClientRect().bottom) - inside;
    return { drawn: Number.parseFloat(getComputedStyle(node).backgroundSize.split(' ')[1]), end, header: header.offsetHeight };
  });
  const strayed = async () => { const { drawn, end } = await band(); return Math.abs(drawn - end); };
  await expect(exercise.locator('.exercise-hero')).toBeVisible();
  await expect.poll(strayed).toBeLessThanOrEqual(1);
  const top = await band();
  expect(top.end).toBeGreaterThan(top.header + 60);

  // It follows the band up as that scrolls away, and stops at the pinned header.
  await exercise.evaluate(node => { node.scrollTop = 60; });
  await expect.poll(async () => Math.abs((await band()).drawn - (top.end - 60))).toBeLessThanOrEqual(1);
  expect(await strayed()).toBeLessThanOrEqual(1);
  await exercise.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect.poll(async () => { const { drawn, header } = await band(); return Math.abs(drawn - header); }).toBeLessThanOrEqual(1);
});
