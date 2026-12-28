import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';

/// A watch finishes over its own route with the token it was paired with, which this stands in for. It cannot ask
/// about future workouts, so the app does the next time it is opened.
test('a workout finished on the watch asks once about future workouts when the app is opened', { tag: '@phone' }, async ({ page, playwright }, info) => {
  await signIn(page, 'e2e-lifter');
  const origin = new URL(page.url()).origin;
  const headers = { 'X-Workout-Request': '1', Origin: origin };
  const open = await (await page.request.get('/api/workouts/active')).json();
  if (open) await page.request.post(`/api/workouts/${open.id}/discard`, { headers });
  const catalog = await (await page.request.get('/api/exercises')).json();
  const bench = catalog.find((exercise: { name: string }) => exercise.name === 'Barbell bench press') ?? catalog[0];
  const other = catalog.find((exercise: { id: string }) => exercise.id !== bench.id);
  const exercise = { exerciseId: bench.id, sourceName: bench.name, sets: [{ repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90 }], restSeconds: 90 };
  const created = await page.request.post('/api/programs', { headers, data: {
    name: `Watch finish ${info.project.name} ${Date.now()}`, workouts: [1, 2, 3, 4].map(week => ({ week, name: 'Upper', exercises: [exercise] }))
  } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const program = await created.json();
  const watch = await pairedWatch(page, playwright, origin, headers);
  const sessions: string[] = [];
  const names = async () => (await (await page.request.get(`/api/programs/${program.id}`)).json())
    .workouts.map((day: { exercises: { sourceName: string }[] }) => day.exercises[0].sourceName);

  /// Swaps the exercise, logs its set, and finishes on the watch.
  async function trainOnWatch(week: number) {
    const started = await page.request.post('/api/workouts', { headers, data: { templateId: program.workouts[week - 1].id } });
    expect(started.ok(), await started.text()).toBeTruthy();
    let session = await started.json();
    sessions.push(session.id);
    const swapped = await page.request.post(`/api/workouts/${session.id}/substitution`, { headers, data: {
      sessionExerciseId: session.exercises[0].id, replacementExerciseId: other.id, replacementName: other.name,
      revision: session.revision, idempotencyId: crypto.randomUUID()
    } });
    session = await swapped.json();
    const logged = await page.request.patch(`/api/workouts/${session.id}/sets/${session.exercises[0].sets[0].id}`, { headers, data: {
      revision: session.revision, mutationId: crypto.randomUUID(), weightKg: 40, reps: 10, done: true
    } });
    expect(logged.ok(), await logged.text()).toBeTruthy();
    const finished = await watch.post(`/api/watch/workouts/${session.id}/finish`, { data: {
      revision: (await logged.json()).revision, mutationId: crypto.randomUUID(), finishedAt: new Date().toISOString()
    } });
    expect(finished.ok(), await finished.text()).toBeTruthy();
  }

  const question = page.getByRole('dialog', { name: 'Update future workouts?', exact: true });
  try {
    if (!program.active) await page.request.post(`/api/programs/${program.id}/active`, { headers, data: { active: true, revision: program.revision } });

    // Closed without a choice, even while the answer cannot be sent: the program stays, and it is not asked again.
    await trainOnWatch(1);
    await page.goto('/');
    await expect(question).toBeVisible({ timeout: 15000 });
    await expect(question.getByRole('radio', { name: 'This workout only', exact: true })).toBeChecked();
    await page.route('**/plan-review', route => route.abort());
    await question.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(page.getByText('Your program stays as it was.')).toBeVisible();
    await page.unroute('**/plan-review');
    const handedOver = page.waitForResponse(response => response.url().endsWith(`/api/workouts/${sessions[0]}/plan-review`));
    await page.reload();
    expect((await handedOver).ok()).toBeTruthy();
    await expect(question).toHaveCount(0);
    expect(await names()).toEqual(Array(4).fill(bench.name));

    // Carried over: the trained weeks stay as they were, the later ones follow, and the question is gone.
    await trainOnWatch(2);
    await page.reload();
    await expect(question).toBeVisible({ timeout: 15000 });
    await question.getByRole('radio', { name: /Matching future workouts/ }).check();
    await question.getByRole('button', { name: 'Update future workouts', exact: true }).click();
    await expect(page.getByText('2 future workouts updated.')).toBeVisible();
    await expect(question).toHaveCount(0);
    expect(await names()).toEqual([bench.name, bench.name, other.name, other.name]);
    await page.reload();
    await expect(page.locator('[data-page-heading]')).toBeVisible();
    await expect.poll(async () => (await (await page.request.get('/api/bootstrap/launch')).json()).planReviews).toEqual([]);
    await expect(question).toHaveCount(0);
  } finally {
    const active = await (await page.request.get('/api/workouts/active')).json().catch(() => null);
    if (active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers }).catch(() => {});
    for (const id of sessions) await page.request.delete(`/api/workouts/${id}`, { headers }).catch(() => {});
    await page.request.delete(`/api/programs/${program.id}`, { headers }).catch(() => {});
    await watch.dispose();
  }
});

async function pairedWatch(page: Page, playwright: typeof import('@playwright/test'), origin: string, headers: Record<string, string>) {
  const deviceToken = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const watch = await playwright.request.newContext({ baseURL: origin, extraHTTPHeaders: { 'X-Workout-Wear-Client': '1', 'X-Workout-Device-Token': deviceToken } });
  const started = await watch.post('/api/watch/pairing/start', { data: { deviceId: `e2e-${crypto.randomUUID()}`, deviceName: 'Test watch', deviceToken } });
  expect(started.ok(), await started.text()).toBeTruthy();
  const approved = await page.request.post('/api/watch/pairing/approve', { headers, data: { code: (await started.json()).code } });
  expect(approved.ok(), await approved.text()).toBeTruthy();
  return watch;
}
