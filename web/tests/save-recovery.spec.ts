import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { signIn } from './signIn';

type Listed = { id: string; name: string };

const write = (page: Page) => ({ 'X-Workout-Request': '1', Origin: new URL(page.url()).origin });
const named = async (page: Page, name: string) => (await (await page.request.get('/api/programs')).json() as Listed[]).filter(item => item.name.startsWith(name));

test('a new program whose answer was lost is opened by the next press, with what was changed since', async ({ page }) => {
  await signIn(page);
  await page.goto('/workouts');
  const name = `Lost answer ${Date.now()}`;
  try {
    await page.getByRole('button', { name: 'New', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New program', exact: true }).click();
    await page.getByLabel('Program name').fill(name);
    await page.getByRole('button', { name: 'Day 1', exact: true }).click();
    await page.getByRole('button', { name: 'Library exercise for New exercise', exact: true }).click();
    const picker = page.getByRole('dialog', { name: /Choose (?:a library )?exercise for New exercise/ });
    await picker.getByRole('button', { name: 'Map Barbell bench press', exact: true }).click();
    const day = page.locator('.day-detail-modal');
    await day.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(day.getByRole('button', { name: 'Save changes', exact: true })).toBeHidden();
    await day.getByRole('button', { name: 'Close dialog', exact: true }).click();

    // The server makes the program and its answer never arrives, twice.
    const create = page.getByRole('button', { name: 'Create program', exact: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.route('**/api/programs/from-editor', async route => { await route.fetch(); await route.abort('connectionreset'); }, { times: 1 });
      await create.click();
      await expect(page.locator('.program-builder-page > .card-feedback')).toBeVisible();
    }
    expect(await named(page, name)).toHaveLength(1);

    await page.getByLabel('Program name').fill(`${name} renamed`);
    await create.click();
    await expect(page.locator('.library-program-card').filter({ hasText: `${name} renamed` })).toBeVisible();
    expect((await named(page, name)).map(item => item.name)).toEqual([`${name} renamed`]);
  } finally {
    for (const program of await named(page, name)) await page.request.delete(`/api/programs/${program.id}`, { headers: write(page) });
  }
});

test('reloading a program changed on another device asks before dropping unsaved edits', async ({ page }) => {
  await signIn(page);
  const headers = write(page);
  const bench = (await (await page.request.get('/api/exercises')).json() as Listed[]).find(item => item.name === 'Barbell bench press')!;
  const name = `Two devices ${Date.now()}`;
  const response = await page.request.post('/api/programs', { headers, data: { name, workouts: [
    { week: 1, name: 'Upper', exercises: [{ exerciseId: bench.id, sourceName: bench.name, sets: [{ repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90 }] }] }] } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id } = await response.json() as Listed;
  const elsewhere = await page.context().newPage();
  const edit = async (target: Page) => {
    await target.goto('/workouts');
    await target.locator('.program-card, .library-program-card').filter({ hasText: name }).getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
    await target.getByRole('menuitem', { name: 'Edit program', exact: true }).click();
    await expect(target.getByLabel('Program name')).toHaveValue(name);
  };
  try {
    await edit(page);
    await edit(elsewhere);
    await elsewhere.getByLabel('Program name').fill(`${name} other`);
    await elsewhere.getByRole('button', { name: 'Save program', exact: true }).click();
    await expect.poll(async () => (await named(page, name))[0].name).toBe(`${name} other`);

    const field = page.getByLabel('Program name');
    await field.fill(`${name} mine`);
    await page.getByRole('button', { name: 'Save program', exact: true }).click();
    await page.getByRole('button', { name: 'Reload program', exact: true }).click();
    const asking = page.getByRole('dialog', { name: 'Reload this program?', exact: true });
    await asking.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await expect(asking).toBeHidden();
    await expect(field).toHaveValue(`${name} mine`);

    await page.getByRole('button', { name: 'Reload program', exact: true }).click();
    await asking.getByRole('button', { name: 'Reload and discard', exact: true }).click();
    await expect(field).toHaveValue(`${name} other`);
    await expect(page.getByRole('button', { name: 'Save program', exact: true })).toHaveCount(0);
  } finally {
    await elsewhere.close();
    await page.request.delete(`/api/programs/${id}`, { headers });
  }
});

test('undoing a weight step after changing units puts back the step as it was typed', async ({ page }) => {
  await signIn(page);
  const headers = write(page);
  const { preferences } = await (await page.request.get('/api/bootstrap')).json();
  const name = `Unit undo ${Date.now()}`;
  const created = await page.request.post('/api/exercises/custom', { headers, data: { name, muscle: 'Quads', secondaryMuscles: [], equipment: 'Barbell',
    category: 'Free Weights', loadModel: 'external', trackingMode: 'reps', weightBasis: 'total' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { id } = await created.json() as Listed;
  const setup = async (unit: 'kg' | 'lb') => {
    expect((await page.request.put('/api/preferences', { headers, data: { ...preferences, unit } })).ok()).toBeTruthy();
    await page.goto('/exercises');
    await page.getByRole('textbox', { name: 'Search exercises', exact: true }).fill(name);
    await page.getByRole('button', { name: `View ${name} details`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name, exact: true });
    await dialog.getByRole('button', { name: 'Setup', exact: true }).click();
    const steps = dialog.getByRole('region', { name: 'Weight steps', exact: true });
    return { steps, step: steps.getByRole('textbox', { name: `Weight increase (${unit})`, exact: true }) };
  };
  try {
    const kg = await setup('kg');
    await kg.step.fill('2');
    await kg.step.press('Enter');
    await expect(kg.steps.getByRole('status')).toHaveText('Saved');

    const lb = await setup('lb');
    await expect(lb.step).toHaveValue('5');
    await lb.step.fill('10');
    await lb.step.press('Enter');
    await expect(lb.steps.getByRole('status')).toHaveText('Saved');
    const undone = page.waitForResponse(answer => answer.request().method() === 'PUT' && answer.url().includes('/load-settings'));
    await lb.steps.getByRole('button', { name: 'Undo', exact: true }).click();
    expect((await undone).ok()).toBeTruthy();
    await expect(lb.step).toHaveValue('5');

    await expect((await setup('kg')).step).toHaveValue('2');
  } finally {
    await page.request.put('/api/preferences', { headers, data: preferences });
    await page.request.delete(`/api/exercises/custom/${id}`, { headers }).catch(() => {});
  }
});
