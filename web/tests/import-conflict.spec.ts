import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ImportDraft, ImportView } from '../src/types';

test.use({ serviceWorkers: 'block' });

const headers = { Origin: `http://localhost:${process.env.WORKOUT_TEST_WEB_PORT || '5182'}`, 'X-Workout-Request': '1' };
const set = { repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 120 };
const day = (week: number, name: string, notes?: string) => ({ key: `w${week}-${name.replace(/\s/g, '')}`, week, name,
  exercises: [{ sourceName: 'Barbell bench press', sets: [set, set], ...(notes ? { notes } : {}) }] });

async function discardDrafts(page: Page) {
  for (const item of await (await page.request.get('/api/imports')).json() as { id: string }[])
    await page.request.post(`/api/imports/${item.id}/discard`, { headers });
}

async function review(page: Page, days: ReturnType<typeof day>[]) {
  await page.goto('/import');
  await page.getByLabel('Program JSON file').setInputFiles({ name: 'plan.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 1, program: { name: 'Shared plan', days } })) });
  await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeVisible();
}

async function stored(page: Page) {
  const [first] = await (await page.request.get('/api/imports')).json() as { id: string }[];
  return await (await page.request.get(`/api/imports/${first.id}`)).json() as ImportView & { draft: ImportDraft };
}

/// Saves the way a second device would: from the stored draft, behind this page's back.
async function otherDevice(page: Page, change: (draft: ImportDraft) => void) {
  const view = await stored(page);
  change(view.draft);
  const response = await page.request.put(`/api/imports/${view.id}`, { headers, data: { ...view.draft, revision: view.revision } });
  expect(response.ok(), await response.text()).toBe(true);
}

const names = async (page: Page) => (await stored(page)).draft.workouts.map(workout => workout.name);

test.beforeEach(async ({ page }) => { await discardDrafts(page); });
test.afterEach(async ({ page }) => { await discardDrafts(page); });

test('edits from two devices are combined, and only the same thing changed twice asks', async ({ page }, info) => {
  await review(page, [day(1, 'Upper A'), day(1, 'Lower A'), day(2, 'Upper A')]);
  await otherDevice(page, draft => { draft.workouts[0].name = 'Named elsewhere'; });
  await page.getByRole('button', { name: 'Add rest day', exact: true }).click();
  await expect(page.getByText('Combined with changes from another device.')).toBeVisible();
  expect((await stored(page)).draft.workouts.filter(workout => workout.week === 1)).toHaveLength(3);
  expect(await names(page)).toContain('Named elsewhere');

  await otherDevice(page, draft => { draft.workouts[0].name = 'Their name'; draft.workouts[1].name = 'Their lower day'; });
  await page.getByRole('button', { name: 'Named elsewhere', exact: true }).click();
  const name = page.getByLabel('Day name', { exact: true });
  await name.fill('My name');
  await name.blur();
  const ask = page.getByRole('dialog', { name: 'Changed on two devices', exact: true });
  await expect(ask.getByRole('listitem')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('import-conflict.png') });
  // Closing the question decides nothing: the edit waits here, unsaved, with a way to try again.
  await ask.getByRole('button', { name: 'Close dialog', exact: true }).click();
  expect(await names(page)).toContain('Their name');
  await page.getByRole('dialog').getByRole('button', { name: 'Retry save', exact: true }).click();
  await ask.getByRole('button', { name: 'Keep mine', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => names(page)).toContain('My name');
  expect(await names(page)).toContain('Their lower day');

  await otherDevice(page, draft => { draft.workouts[0].name = 'Their second name'; });
  await name.fill('My second name');
  await name.blur();
  await ask.getByRole('button', { name: /^Use the other device/ }).click();
  await expect(name).toHaveValue('Their second name');
  await expect(page.getByRole('button', { name: 'Retry save', exact: true })).toHaveCount(0);
});

test('a gap and a contradiction are settled from the review list and stay settled', async ({ page }) => {
  const conflicting = 'All sets go to true failure.';
  await review(page, [day(1, 'Upper', conflicting), day(2, 'Upper', conflicting), day(4, 'Upper', conflicting)]);
  await page.getByRole('button', { name: /^Close the gap/ }).click();
  await expect.poll(async () => (await stored(page)).draft.workouts.map(workout => workout.week)).toEqual([1, 2, 3]);
  // The same note in every week is one row, and one press answers for all of them.
  await page.getByRole('button', { name: /^Keep as written/ }).click();
  await expect(page.locator('.iri-row')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeVisible();
  await expect(page.locator('.iri-row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Accept and create program' })).toBeEnabled();
});

test('discarding asks first, and a rejected file leaves the open draft alone', async ({ page }) => {
  await review(page, [day(1, 'Upper A')]);
  await page.getByRole('button', { name: 'Draft actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Discard draft', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'Discard this import?', exact: true });
  await ask.getByRole('button', { name: 'Keep reviewing', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await page.getByLabel('Program JSON file').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{ "version": 1, "program": {} }') });
  await expect(page.locator('.iep-failure')).toContainText('not imported');
  await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeVisible();
  expect(await names(page)).toEqual(['Upper A']);
  await page.getByRole('button', { name: 'Draft actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Discard draft', exact: true }).click();
  await ask.getByRole('button', { name: 'Discard import', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review', exact: true })).toHaveCount(0);
  expect(await (await page.request.get('/api/imports')).json()).toEqual([]);
});
