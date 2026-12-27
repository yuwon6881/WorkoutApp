import { expect, test } from '@playwright/test';
import { signIn } from './signIn';

test.use({ serviceWorkers: 'block' });

test('program days preview loads before and during training, and exercise notes require Save changes', async ({ page }) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const active = await (await page.request.get('/api/workouts/active')).json();
  if (active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers });
  const catalog = await (await page.request.get('/api/exercises')).json();
  const bench = catalog.find((exercise: { name: string }) => exercise.name === 'Barbell bench press') ?? catalog[0];
  const plannedExercises = [
    { exerciseId: bench.id, sourceName: bench.name, note: 'Keep shoulders set' },
    { exerciseId: null, sourceName: 'Leg curl', note: '' }
  ];
  const sets = [{ repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 60, warmup: false }];
  const name = `Retry audit ${Date.now()}`;
  const created = await page.request.post('/api/programs', { headers, data: {
    name, workouts: [
      { week: 1, name: 'Original day', exercises: plannedExercises.map(exercise => ({ ...exercise, sets })) },
      { week: 1, name: 'Percentage day', exercises: [{ ...plannedExercises[0], sets: [{ ...sets[0], loadText: '80%' }] }] }
    ]
  } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const program = await created.json();
  const activated = await page.request.post(`/api/programs/${program.id}/active`, { headers, data: { active: true, revision: program.revision } });
  expect(activated.ok(), await activated.text()).toBeTruthy();
  let previewRequests = 0;
  await page.route(`**/api/templates/${program.workouts[0].id}/start-preview`, route => {
    previewRequests++;
    return route.fulfill({ json: program.workouts[0].exercises.map((exercise: { id: string }, index: number) => ({
      templateExerciseId: exercise.id,
      sets: [{ position: 0, warmup: false, weightKg: index === 0 ? 72.5 + (previewRequests - 1) * 2.5 : 50, resistanceMode: 'external' }]
    })) });
  });
  await page.route(`**/api/templates/${program.workouts[1].id}/start-preview`, route => route.fulfill({ json: [{
    templateExerciseId: program.workouts[1].exercises[0].id,
    sets: [{ position: 0, warmup: false, weightKg: 120, resistanceMode: 'external' }]
  }] }));
  try {
    await page.goto('/workouts');
    const card = page.locator('.program-card').filter({ hasText: name });
    await card.getByRole('button', { name: 'View Original day', exact: true }).click();
    const dialog = page.locator('.day-detail-modal');
    // The overview before Start only shows the plan; programs are edited from their own menu.
    await expect(dialog.getByRole('button', { name: 'Start workout', exact: true })).toBeVisible();
    await expect(dialog.getByRole('textbox')).toHaveCount(0);
    await expect(dialog.getByRole('spinbutton')).toHaveCount(0);
    await expect.poll(() => previewRequests).toBe(1);
    await expect(dialog.locator('.readonly-set-load').first()).toHaveText('at 72.5 kg');
    const hamstringsLabel = dialog.locator('.day-muscle-name', { hasText: 'Hamstrings' });
    await expect(hamstringsLabel).toBeVisible();
    const muscleLabelsStayOnOneLine = await hamstringsLabel.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length === 1;
    });
    expect(muscleLabelsStayOnOneLine).toBe(true);
    expect(await hamstringsLabel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    // The day leads with its size, then the body it trains, then the exercises under a heading of their own.
    await expect(dialog.getByRole('group', { name: 'Workout summary' })).toContainText('Working sets');
    const section = dialog.getByRole('region', { name: 'Exercises', exact: true });
    await expect(section.getByRole('heading', { name: 'Exercises', exact: true })).toBeVisible();
    const box = async (selector: string) => (await dialog.locator(selector).first().boundingBox())!;
    expect(Math.abs((await box('.day-muscles')).x - (await box('.readonly-exercise-thumb')).x)).toBeLessThan(1);
    expect((await box('.day-muscles')).y).toBeLessThan((await box('.day-exercises')).y);
    // Choosing a muscle says how many exercises train it, since those may be further down.
    await dialog.getByRole('button', { name: /^Hamstrings,/ }).click();
    await expect(section.getByRole('status')).toHaveText('1 of 2 trains Hamstrings');
    const steppedBack = dialog.locator('.readonly-exercise.exercise-dimmed');
    await expect(steppedBack).toHaveCount(1);
    await expect(steppedBack).toContainText(bench.name);
    await dialog.getByRole('button', { name: /^Hamstrings,/ }).click();
    await expect(section.getByRole('status')).toHaveText('');
    await expect(steppedBack).toHaveCount(0);
    // The body answers a press as the list does.
    const lit = dialog.locator('.workout-figure .muscle-thumb-region.is-highlighted').first();
    await lit.dispatchEvent('click');
    await expect(section.getByRole('status')).toHaveText(/^\d of 2 trains? /);
    await lit.dispatchEvent('click');
    await expect(section.getByRole('status')).toHaveText('');
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await card.getByRole('button', { name: 'View Original day', exact: true }).click();
    await expect(page.locator('.day-detail-modal .readonly-set-load').first()).toHaveText('at 75 kg');
    expect(previewRequests).toBe(2);

    await dialog.getByRole('button', { name: 'Start workout', exact: true }).click();
    const logger = page.getByRole('dialog', { name: 'Original day', exact: true });
    const note = logger.getByRole('textbox', { name: 'Exercise notes' });
    const save = logger.getByRole('button', { name: 'Save changes', exact: true });
    const activeNote = async () => (await (await page.request.get('/api/workouts/active')).json()).exercises[0].note;
    await expect(note).toHaveValue('Keep shoulders set');
    await note.fill('Accidental edit');
    await note.blur();
    await expect(save).toBeEnabled();
    expect(await activeNote()).toBe('Keep shoulders set');
    await logger.getByRole('button', { name: 'Cancel note edit' }).click();
    await expect(note).toHaveValue('Keep shoulders set');
    await expect(save).toBeHidden();
    await note.fill('Keep grip even');
    await save.click();
    await expect.poll(activeNote).toBe('Keep grip even');

    await logger.getByRole('button', { name: 'Minimize workout' }).click();
    await card.getByRole('button', { name: 'View Percentage day', exact: true }).click();
    await expect(dialog.locator('.readonly-set-load')).toHaveText('at 120 kg');
    await expect(dialog.getByText('Keep shoulders set', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start workout', exact: true })).toBeDisabled();
  } finally {
    const running = await (await page.request.get('/api/workouts/active')).json();
    if (running?.templateId === program.workouts[0].id) {
      const discarded = await page.request.post(`/api/workouts/${running.id}/discard`, { headers });
      expect(discarded.ok(), await discarded.text()).toBeTruthy();
    }
    await page.request.delete(`/api/programs/${program.id}`, { headers });
  }
});
