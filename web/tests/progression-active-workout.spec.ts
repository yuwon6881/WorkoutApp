import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { signIn } from './signIn';

type Result = { weightKg: number; reps: number; rir: number };
type Session = { id: string; name: string; revision: number; exercises: { sets: { id: string }[] }[] };

const write = (page: Page) => ({ 'X-Workout-Request': '1', Origin: new URL(page.url()).origin });

/// Logs one past workout, a list of sets per exercise.
async function train(page: Page, templateId: string, results: Result[][]) {
  const headers = write(page);
  const started = await page.request.post('/api/workouts', { headers, data: { templateId } });
  expect(started.ok(), await started.text()).toBeTruthy();
  const session = await started.json() as Session;
  let { revision } = session;
  for (const [row, sets] of results.entries()) {
    for (const [index, { weightKg, reps, rir }] of sets.entries()) {
      const logged = await page.request.patch(`/api/workouts/${session.id}/sets/${session.exercises[row].sets[index].id}`, {
        headers, data: { revision, mutationId: crypto.randomUUID(), weightKg, reps, rpe: 10 - rir, rir: String(rir), done: true } });
      expect(logged.ok(), await logged.text()).toBeTruthy();
      ({ revision } = await logged.json() as Session);
    }
  }
  const finished = await page.request.post(`/api/workouts/${session.id}/finish`, { headers, data: { revision } });
  expect(finished.ok(), await finished.text()).toBeTruthy();
}

test('straight sets go up together in the open workout, and the open set follows what they turn into', { tag: '@phone' }, async ({ page }, info) => {
  await signIn(page);
  const headers = write(page);
  const active = await (await page.request.get('/api/workouts/active')).json();
  if (active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers });
  const tag = `${info.project.name} ${Date.now().toString(36)}`;
  const custom = async (name: string) => {
    const response = await page.request.post('/api/exercises/custom', { headers, data: { name: `${name} ${tag}`, muscle: 'Chest', equipment: 'Barbell', loadModel: 'external', weightBasis: 'total' } });
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json() as { id: string; name: string };
  };
  const press = await custom('Open set press');
  const row = await custom('Cold start row');
  const straight = { repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90 };
  const template = await page.request.post('/api/templates', { headers, data: { name: `Follow ${tag}`, focus: '', note: '', exercises: [
    { exerciseId: press.id, sourceName: press.name, sets: [straight, straight, { repMin: null, repMax: null, repsText: 'AMRAP', targetRpe: 10, restSeconds: 90 }] },
    { exerciseId: row.id, sourceName: row.name, sets: [straight, straight, straight] }
  ] } });
  expect(template.ok(), await template.text()).toBeTruthy();
  const { id: templateId } = await template.json() as { id: string };
  let sessionId: string | undefined;
  try {
    // The press earned its step on both straight sets. The row's first set was logged hard, but the two after it were not.
    await train(page, templateId, [
      [{ weightKg: 50, reps: 10, rir: 2 }, { weightKg: 50, reps: 10, rir: 2 }, { weightKg: 50, reps: 12, rir: 0 }],
      [{ weightKg: 50, reps: 8, rir: 1 }, { weightKg: 50, reps: 8, rir: 3 }, { weightKg: 50, reps: 8, rir: 3 }]
    ]);
    const started = await page.request.post('/api/workouts', { headers, data: { templateId } });
    expect(started.ok(), await started.text()).toBeTruthy();
    const session = await started.json() as Session;
    sessionId = session.id;

    await page.goto('/');
    const sheet = page.getByRole('dialog', { name: session.name, exact: true });
    const weight = (exercise: string, set: number) => sheet.getByRole('spinbutton', { name: `${exercise} set ${set} weight`, exact: true });
    for (const set of [1, 2, 3]) await expect(weight(press.name, set)).toHaveValue('52.5');

    // Far short of the plan: the second set comes down, and the open set comes down with it.
    const patched = page.waitForResponse(answer => answer.request().method() === 'PATCH' && answer.url().includes('/sets/'));
    await sheet.getByRole('spinbutton', { name: `${press.name} set 1 reps`, exact: true }).click();
    const entry = page.getByRole('dialog', { name: 'Reps & RIR', exact: true });
    await entry.getByRole('button', { name: '5', exact: true }).click();
    await entry.getByRole('radio', { name: /^0 RIR/ }).click();
    await expect(entry).toBeHidden();
    await sheet.getByRole('button', { name: `Log ${press.name} set 1`, exact: true }).click();
    await patched;
    await expect(weight(press.name, 2)).not.toHaveValue('52.5');
    const lowered = await weight(press.name, 2).inputValue();
    expect(Number(lowered)).toBeLessThan(52.5);
    await expect(weight(press.name, 3)).toHaveValue(lowered);
    await sheet.screenshot({ path: info.outputPath('open-set-follows.png'), animations: 'disabled' });

    await sheet.getByRole('tab', { name: new RegExp(`^${row.name}, `) }).click();
    for (const set of [1, 2, 3]) await expect(weight(row.name, set)).toHaveValue('50');
  } finally {
    if (sessionId) await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
    await page.request.delete(`/api/templates/${templateId}`, { headers });
    for (const { id } of [press, row]) await page.request.delete(`/api/exercises/custom/${id}`, { headers });
  }
});
