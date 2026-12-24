import { expect, test } from '@playwright/test';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { join } from 'node:path';
import { signIn } from './signIn';

const USER = 'e2e-lifter';
const screenshotsDirectory = process.env.WORKOUT_TEST_SCREENSHOTS || 'artifacts';

type Catalog = { id: string; name: string; trackingMode: string }[];
type SavedSet = { repMin: number | null; repMax: number | null; targetRpe: number | null; rir: string | null; notes: string | null; warmup: boolean };
type SavedExercise = { exerciseId: string; name: string; sourceName: string; sequenceGroup: string; restSeconds: number | null; repeatRole: string | null; sets: SavedSet[] };
type SavedDay = { id: string; name: string; revision: number; repeatGroup: string | null; exercises: SavedExercise[] };
type SavedProgram = { id: string; name: string; workouts: SavedDay[] };

const set = { repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90 };
const planned = (item: Catalog[number], extra: object = {}) => ({ exerciseId: item.id, sourceName: item.name, sets: [set, set], ...extra });

/// Signs in and hands over the exercises every test plans with. The held one is the lifter's own.
async function start(page: Page) {
  await signIn(page, USER);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const list = async () => await (await page.request.get('/api/exercises')).json() as Catalog;
  let catalog = await list();
  if (!catalog.some(item => item.name === 'Timed test hold')) {
    const made = await page.request.post('/api/exercises/custom', { headers, data: { name: 'Timed test hold', muscle: 'Core', equipment: 'Bodyweight', trackingMode: 'duration' } });
    expect(made.ok(), await made.text()).toBeTruthy();
    catalog = await list();
  }
  const named = (name: string) => catalog.find(item => item.name === name)!;
  return { headers, bench: named('Barbell bench press'), squat: named('Barbell back squat'), hold: named('Timed test hold') };
}

async function create(request: APIRequestContext, headers: Record<string, string>, name: string, workouts: object[]): Promise<SavedProgram> {
  const response = await request.post('/api/programs', { headers, data: { name, workouts } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

const stored = async (page: Page, id: string) => await (await page.request.get(`/api/programs/${id}`)).json() as SavedProgram;

async function openEditor(page: Page, name: string) {
  await page.goto('/workouts');
  const card = page.locator('.program-card, .library-program-card').filter({ hasText: name });
  await card.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit program', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Edit program', exact: true })).toBeVisible();
}

async function openDay(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name, exact: true }).click();
  const day = page.locator('.day-detail-modal');
  await expect(day).toBeVisible();
  return day;
}

async function openExercise(day: Locator, name: string) {
  const heading = day.locator('.exercise-fold').filter({ hasText: name });
  if (await heading.getAttribute('aria-expanded') !== 'true') await heading.click();
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
}

async function act(page: Page, day: Locator, exercise: string, action: string) {
  await day.getByRole('button', { name: `Actions for ${exercise}`, exact: true }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

async function setType(page: Page, day: Locator, exercise: string, current: string, next: string) {
  await day.getByRole('button', { name: new RegExp(`type for ${exercise}: ${current}$`) }).click();
  await page.getByRole('option', { name: next, exact: true }).click();
}

async function swap(page: Page, day: Locator, from: string, to: string) {
  await day.getByRole('button', { name: `Library exercise for ${from}`, exact: true }).click();
  const picker = page.getByRole('dialog', { name: `Choose exercise for ${from}`, exact: true });
  await picker.getByRole('textbox', { name: 'Search exercises' }).fill(to);
  await picker.getByRole('button', { name: `Swap ${to}`, exact: true }).click();
  await expect(picker).toBeHidden();
}

const closeDay = (day: Locator) => day.getByRole('button', { name: 'Close dialog', exact: true }).click();
/// The page's own Save, once the day is closed. It returns to the workouts when the server accepted it.
async function savePage(page: Page) {
  await page.getByRole('button', { name: 'Save program', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Workouts', exact: true })).toBeVisible();
}

test('set types, ranges, supersets and the order of a day are saved as they were edited', async ({ page }, info) => {
  const { headers, bench, squat, hold } = await start(page);
  const name = `Edit operations ${info.project.name} ${Date.now()}`;
  const program = await create(page.request, headers, name, [{ week: 1, name: 'Mixed day', exercises: [
    planned(bench), planned(squat), planned(hold, { sets: [{ repMin: 30, repMax: 45, targetRpe: null, restSeconds: 60 }] })
  ] }]);
  try {
    await openEditor(page, name);
    const day = await openDay(page, 'Mixed day');

    // Typing a new minimum passes through 1, which must neither move the maximum nor drop the range.
    await openExercise(day, bench.name);
    const min = day.getByRole('spinbutton', { name: `${bench.name} set 1 min reps`, exact: true });
    const max = day.getByRole('spinbutton', { name: `${bench.name} set 1 max reps`, exact: true });
    await min.click();
    await min.press('ControlOrMeta+a');
    await min.pressSequentially('10');
    await expect(min).toHaveValue('10');
    await expect(max).toHaveValue('10');
    await min.fill('');
    await min.pressSequentially('6');
    await expect(max).toHaveValue('10');

    await day.getByRole('button', { name: 'Add another set', exact: true }).click();
    await setType(page, day, bench.name, 'Set 3', 'Drop set');
    await setType(page, day, bench.name, 'Set 1', 'Warm-up');
    // Pairing and moving are saved with the day; the sets still held above must not be lost to them.
    await act(page, day, bench.name, 'Pair into superset');
    await page.getByRole('dialog', { name: `Superset · ${bench.name}`, exact: true }).getByRole('button', { name: hold.name }).click();
    // The partner moves up beside the exercise it is trained with, and others step over the pair.
    const order = day.locator('.exercise-fold');
    await expect(order).toHaveText([/bench press/i, /Timed test hold/, /squat/i]);
    await openExercise(day, squat.name);
    await act(page, day, squat.name, 'Move up');
    await expect(order).toHaveText([/squat/i, /bench press/i, /Timed test hold/]);
    await act(page, day, squat.name, 'Move down');
    await openExercise(day, hold.name);
    await expect(day.getByText('RIR', { exact: true })).toHaveCount(0);
    await setType(page, day, hold.name, 'Set 1', 'Pause set');
    await day.getByRole('button', { name: 'Add another set', exact: true }).click();
    await expect(order).toHaveText([/bench press/i, /Timed test hold/, /squat/i]);
    await day.screenshot({ path: join(screenshotsDirectory, `${info.project.name}-program-edit-operations.png`) });
    await day.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(day.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0);
    await closeDay(day);
    await savePage(page);

    const [saved] = (await stored(page, program.id)).workouts;
    expect(saved.exercises.map(item => [item.name, item.sequenceGroup])).toEqual([[bench.name, 'A1'], [hold.name, 'A2'], [squat.name, '']]);
    const [first, held] = saved.exercises;
    expect(first.sets.map(item => [item.repMin, item.repMax, item.warmup, item.targetRpe, item.notes])).toEqual([
      [6, 10, true, null, null], [8, 10, false, 8, null], [8, 10, false, 8, 'Dropset']]);
    expect(held.sets.map(item => [item.repMin, item.repMax, item.targetRpe, item.rir, item.notes])).toEqual([
      [30, 45, null, null, 'Pause set'], [30, 45, null, null, 'Pause set']]);

    // It opens again as it was saved, with nothing to save.
    await openEditor(page, name);
    const again = await openDay(page, 'Mixed day');
    await openExercise(again, bench.name);
    await expect(again.getByRole('button', { name: new RegExp(`type for ${bench.name}: `) })).toHaveText([/1\s*Warm-up/, /1\s*Set/, /2\s*Drop set/]);
    await act(page, again, bench.name, 'Unlink from superset');
    await closeDay(again);
    await savePage(page);
    expect((await stored(page, program.id)).workouts[0].exercises.map(item => item.sequenceGroup)).toEqual(['', '', '']);
  } finally {
    await page.request.delete(`/api/programs/${program.id}`, { headers }).catch(() => {});
  }
});

test('a swap between reps and time brings its own targets to every workout it reaches', async ({ page }, info) => {
  const { headers, bench, squat, hold } = await start(page);
  const name = `Swap targets ${info.project.name} ${Date.now()}`;
  const linked = (week: number) => ({ week, name: `Push ${week}`, repeatGroup: 'Push', exercises: [planned(bench, { repeatRole: 'press' })] });
  const program = await create(page.request, headers, name, [linked(1), linked(2), linked(3)]);
  try {
    await openEditor(page, name);
    let day = await openDay(page, 'Push 1');
    await openExercise(day, bench.name);
    await swap(page, day, bench.name, hold.name);
    await expect(day.getByRole('spinbutton', { name: `${hold.name} set 1 min seconds`, exact: true })).toHaveValue('30');
    await day.getByRole('button', { name: 'Save changes', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Save changes to 1 exercise', exact: true });
    await expect(review.getByText('library exercise with its new targets', { exact: false }).first()).toBeVisible();
    await review.getByRole('button', { name: `Where to apply the changes to ${bench.name}` }).click();
    await page.getByRole('option', { name: /^Matching repeats/ }).click();
    await review.screenshot({ path: join(screenshotsDirectory, `${info.project.name}-program-edit-swap-reach.png`) });
    await review.getByRole('button', { name: 'Save 1 exercise', exact: true }).click();
    await expect(review).toBeHidden();
    await closeDay(day);

    // One linked day may be trained differently: the swap stays on it and the program still saves.
    await page.getByRole('tab', { name: 'Week 2', exact: true }).click();
    day = await openDay(page, 'Push 2');
    await openExercise(day, hold.name);
    await swap(page, day, hold.name, squat.name);
    await expect(day.getByRole('spinbutton', { name: `${squat.name} set 1 min reps`, exact: true })).toHaveValue('8');
    await day.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByRole('dialog', { name: 'Save changes to 1 exercise', exact: true }).getByRole('button', { name: 'Save 1 exercise', exact: true }).click();
    await closeDay(day);
    await savePage(page);

    const saved = await stored(page, program.id);
    expect(saved.workouts.map(item => item.exercises[0].name)).toEqual([hold.name, squat.name, hold.name]);
    expect(saved.workouts.map(item => item.exercises[0].sets.map(entry => [entry.repMin, entry.repMax, entry.targetRpe]))).toEqual([
      [[30, 60, null], [30, 60, null]], [[8, 12, 8], [8, 12, 8]], [[30, 60, null], [30, 60, null]]]);
    expect(saved.workouts.map(item => [item.repeatGroup, item.exercises[0].repeatRole])).toEqual(Array(3).fill(['Push', 'press']));
  } finally {
    await page.request.delete(`/api/programs/${program.id}`, { headers }).catch(() => {});
  }
});

test('a name being typed is kept when the day closes, and an exercise can be made while editing', async ({ page }, info) => {
  const { headers, bench } = await start(page);
  const name = `Edit names ${info.project.name} ${Date.now()}`;
  const custom = `Custom press ${info.project.name} ${Date.now()}`;
  const program = await create(page.request, headers, name, [{ week: 1, name: 'Push', exercises: [planned(bench, { sourceName: 'Bench (paused)' })] }]);
  let customId = '';
  try {
    await openEditor(page, name);
    const day = await openDay(page, 'Push');
    await day.getByRole('textbox', { name: 'Day name', exact: true }).fill('Push heavy');
    await page.keyboard.press('Escape');
    await expect(day).toBeHidden();

    await openDay(page, 'Push heavy');
    await day.getByRole('button', { name: 'Add exercise', exact: true }).click();
    await day.getByRole('button', { name: 'Library exercise for New exercise', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Choose exercise for New exercise', exact: true });
    await picker.getByRole('button', { name: 'Create custom exercise', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Create custom exercise', exact: true });
    await form.getByRole('textbox', { name: 'Name', exact: true }).fill(custom);
    const made = page.waitForResponse(response => response.url().endsWith('/api/exercises/custom') && response.request().method() === 'POST');
    await form.getByRole('button', { name: 'Create and map exercise', exact: true }).click();
    customId = (await (await made).json()).id;
    await expect(form).toBeHidden();
    await day.getByRole('button', { name: 'Save changes', exact: true }).click();
    // The library the rest of the page reads has it too, so it can be found and shows its own name.
    await expect(day.getByRole('button', { name: `Library exercise for ${custom}`, exact: true })).toBeVisible();
    await day.getByRole('button', { name: `Library exercise for ${custom}`, exact: true }).click();
    const again = page.getByRole('dialog', { name: /^Choose exercise for Custom press/ });
    await again.getByRole('textbox', { name: 'Search exercises' }).fill(custom);
    await expect(again.getByText(custom, { exact: true }).first()).toBeVisible();
    await again.getByRole('button', { name: 'Done', exact: true }).click();
    await closeDay(day);
    await savePage(page);

    const [saved] = (await stored(page, program.id)).workouts;
    expect(saved.name).toBe('Push heavy');
    // The wording the program was written in stays, although the editor shows the library's name.
    expect(saved.exercises.map(item => item.sourceName)).toEqual(['Bench (paused)', custom]);
  } finally {
    await page.request.delete(`/api/programs/${program.id}`, { headers }).catch(() => {});
    if (customId) await page.request.delete(`/api/exercises/custom/${customId}`, { headers }).catch(() => {});
  }
});

test('a removed set leaves the others closed and in place, the last one stays, and an exercise asks before it goes', { tag: '@phone' }, async ({ page }, info) => {
  const { headers, bench, squat } = await start(page);
  const name = `Edit sets ${info.project.name} ${Date.now()}`;
  const sets = [5, 8, 12].map(reps => ({ ...set, repMin: reps, repMax: reps, restSeconds: null }));
  const program = await create(page.request, headers, name, [{ week: 1, name: 'Sets day', exercises: [
    planned(bench, { sets, restSeconds: 120 }), planned(squat)] }]);
  const phone = info.project.name === 'mobile';
  try {
    await openEditor(page, name);
    const day = await openDay(page, 'Sets day');
    await openExercise(day, bench.name);
    const rows = day.locator('.import-set');
    const remove = rows.first().getByRole('button', { name: 'Remove set 1', exact: true });
    const swipeOpen = async () => {
      if (!phone) return;
      const box = (await rows.first().locator('.swipeable-row-surface').boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.55, box.y + 4);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.2, box.y + 4, { steps: 8 });
      await page.mouse.up();
      await expect(day.locator('[data-swipe-open="true"]')).toHaveCount(1);
    };

    for (const left of [[8, 12], [12]]) {
      await swipeOpen();
      await remove.click();
      await expect(rows).toHaveCount(left.length);
      // The next set slides up into the place of the one that went. It must not take its open tray too.
      await expect(day.locator('[data-swipe-open="true"]')).toHaveCount(0);
      for (const [index, reps] of left.entries())
        await expect(day.getByRole('spinbutton', { name: `${bench.name} set ${index + 1} reps`, exact: true })).toHaveValue(String(reps));
    }
    await swipeOpen();
    await expect(remove).toBeDisabled();
    if (phone) await rows.first().getByRole('spinbutton').first().click();

    await day.getByRole('button', { name: new RegExp(`^Rest timer for ${bench.name}`) }).click();
    await page.getByRole('option', { name: 'Default', exact: true }).click();

    await openExercise(day, squat.name);
    await act(page, day, squat.name, 'Delete exercise');
    const asking = page.getByRole('dialog', { name: 'Delete this exercise?', exact: true });
    await asking.getByRole('button', { name: 'Keep exercise', exact: true }).click();
    await expect(day.locator('.exercise-fold')).toHaveCount(2);
    await act(page, day, squat.name, 'Delete exercise');
    await asking.getByRole('button', { name: 'Delete exercise', exact: true }).click();
    await expect(day.locator('.exercise-fold')).toHaveCount(1);

    await day.getByRole('button', { name: 'Save changes', exact: true }).click();
    await closeDay(day);

    const loseAnswer = async () => {
      await page.route(`**/api/programs/${program.id}/plan`, async route => {
        await route.fetch();
        await route.abort('connectionreset');
      }, { times: 1 });
      await page.getByRole('button', { name: 'Save program', exact: true }).click();
      await expect(page.locator('.ptl-save-dock .card-feedback')).toBeVisible();
    };
    // The save lands but its answer is lost, twice over. What is edited after it is saved on top, not refused as
    // somebody else's change, and the day it added is not added twice.
    await page.getByRole('button', { name: 'Add rest day', exact: true }).click();
    await loseAnswer();
    await loseAnswer();
    await page.getByLabel('Program name').fill(`${name} renamed`);
    await savePage(page);
    const after = await stored(page, program.id);
    expect(after.name).toBe(`${name} renamed`);
    expect(after.workouts.map(day => day.name)).toEqual(['Sets day', 'Rest day']);
    const [saved] = after.workouts;
    expect(saved.exercises.map(item => [item.name, item.restSeconds, item.sets.map(entry => entry.repMin)])).toEqual([[bench.name, null, [12]]]);
  } finally {
    await page.request.delete(`/api/programs/${program.id}`, { headers }).catch(() => {});
  }
});
