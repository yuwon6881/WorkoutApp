import { expect, test } from '@playwright/test';
import { signIn } from './signIn';

/// The watch logs through the same server, so any other client stands in for it here: what it
/// logs must reach an open workout by itself, and edits made on both at once must both survive.
test('an open workout shows sets, rests and the finish of another device without a reload', { tag: '@phone' }, async ({ page }, info) => {
  await signIn(page, 'e2e-lifter');
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const active = await (await page.request.get('/api/workouts/active')).json();
  if (active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers });
  const catalog = await (await page.request.get('/api/exercises')).json();
  const bench = catalog.find((exercise: { name: string }) => exercise.name === 'Barbell bench press') ?? catalog[0];
  const other = catalog.find((exercise: { id: string; name: string }) => exercise.name === 'Barbell row' && exercise.id !== bench.id)
    ?? catalog.find((exercise: { id: string; name: string }) => exercise.id !== bench.id && /row/i.test(exercise.name));
  const set = { repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90 };
  const template = await page.request.post('/api/templates', { headers, data: {
    name: `Live sync ${info.project.name} ${Date.now()}`, focus: '', note: '',
    exercises: [{ exerciseId: bench.id, sourceName: bench.name, sets: [set, set, set] }, { exerciseId: other.id, sourceName: other.name, sets: [set, set] }]
  } });
  expect(template.ok(), await template.text()).toBeTruthy();
  const templateId = (await template.json()).id as string;
  let sessionId: string | undefined;
  const current = async () => (await page.request.get(`/api/workouts/${sessionId}`)).json();
  const logElsewhere = async (exercise: number, reps: number, rest?: object, set = 0) => {
    const before = await current();
    const response = await page.request.patch(`/api/workouts/${sessionId}/sets/${before.exercises[exercise].sets[set].id}`, { headers, data: {
      revision: before.revision, mutationId: crypto.randomUUID(), weightKg: 60, reps, done: true, ...(rest ? { rest } : {})
    } });
    expect(response.ok(), await response.text()).toBeTruthy();
  };
  try {
    const started = await page.request.post('/api/workouts', { headers, data: { templateId } });
    expect(started.ok(), await started.text()).toBeTruthy();
    const session = await started.json();
    sessionId = session.id;
    await page.goto('/');
    const sheet = page.getByRole('dialog', { name: session.name, exact: true });
    await expect(sheet).toBeVisible();
    const logged = (number: number) => sheet.getByRole('button', { name: `Unlog ${bench.name} set ${number}`, exact: true });
    await expect(sheet.getByRole('button', { name: `Log ${bench.name} set 1`, exact: true })).toBeVisible();

    await logElsewhere(0, 9, {
      action: 'start', seconds: 90, generation: crypto.randomUUID(), originDeviceId: 'watch', occurredAt: new Date().toISOString()
    });
    await expect(logged(1)).toBeVisible({ timeout: 8000 });
    await expect(sheet.getByRole('button', { name: 'Skip', exact: true }).first()).toBeVisible({ timeout: 8000 });

    // Both at the same moment: the page logs a set while the other device logs one of the next exercise.
    await Promise.all([
      sheet.getByRole('button', { name: `Log ${bench.name} set 2`, exact: true }).click(),
      logElsewhere(1, 7).catch(() => logElsewhere(1, 7))
    ]);
    await expect(logged(2)).toBeVisible();
    await expect(sheet.locator(`[aria-label^="${other.name}, 1 of 2 sets completed"]`)).toBeVisible({ timeout: 10000 });
    await expect.poll(async () => (await current()).exercises.map((exercise: { sets: { done: boolean }[] }) => exercise.sets.filter(row => row.done).length), { timeout: 10000 })
      .toEqual([2, 1]);
    await expect(page.getByText(/changed on another device/i)).toHaveCount(0);

    // Adding a set saves the whole workout. Held back until the other device has logged, that save is
    // refused as out of date and has to carry the other set along rather than ask.
    let release = () => {};
    const otherLogged = new Promise<void>(resolve => { release = resolve; });
    await page.route(`**/api/workouts/${sessionId}`, async route => {
      if (route.request().method() === 'PUT') await otherLogged;
      await route.continue();
    });
    const save = page.waitForRequest(request => request.method() === 'PUT' && request.url().endsWith(`/api/workouts/${sessionId}`));
    await sheet.getByRole('button', { name: 'Add set', exact: true }).click();
    await save;
    await logElsewhere(1, 6, undefined, 1);
    release();
    await expect.poll(async () => (await current()).exercises.map((exercise: { sets: { done: boolean }[] }) =>
      [exercise.sets.filter(row => row.done).length, exercise.sets.length]), { timeout: 15000 }).toEqual([[2, 4], [2, 2]]);
    await expect(sheet.locator(`[aria-label^="${other.name}, 2 of 2 sets completed"]`)).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/changed on another device/i)).toHaveCount(0);

    const last = await current();
    const finished = await page.request.post(`/api/workouts/${sessionId}/finish`, { headers, data: {
      revision: last.revision, mutationId: crypto.randomUUID(), finishedAt: new Date().toISOString()
    } });
    expect(finished.ok(), await finished.text()).toBeTruthy();
    await expect(page.getByText('Workout saved.')).toBeVisible({ timeout: 8000 });
    await expect(sheet.getByRole('button', { name: `Log ${bench.name} set 1`, exact: true })).toHaveCount(0);
  } finally {
    if (sessionId) {
      await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
      await page.request.delete(`/api/workouts/${sessionId}`, { headers });
    }
    await page.request.delete(`/api/templates/${templateId}`, { headers });
  }
});
