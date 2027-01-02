import { expect, test } from '@playwright/test';
import { signIn } from './signIn';

type Row = { id: string; name: string; sets: { id: string }[] };

test('the heaviest weight and the longest hold are announced when logged and kept in the saved workout', async ({ page }, info) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const send = async (method: 'POST' | 'PUT' | 'DELETE', path: string, data?: object) => {
    const response = await page.request.fetch(path, { method, headers, data });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBeTruthy();
    return response.status() === 204 ? null : response.json().catch(() => null);
  };
  const bootstrap = await (await page.request.get('/api/bootstrap')).json();
  if (bootstrap.activeWorkout?.active) await send('POST', `/api/workouts/${bootstrap.activeWorkout.id}/discard`);
  await send('PUT', '/api/preferences', { ...bootstrap.preferences, unit: 'kg' });
  const stamp = `${info.project.name} ${Date.now()}`;
  const press = await send('POST', '/api/exercises/custom', { name: `Record press ${stamp}`, muscle: 'Chest', equipment: 'Barbell', loadModel: 'external' });
  const plank = await send('POST', '/api/exercises/custom', { name: `Record plank ${stamp}`, muscle: 'Core', equipment: 'Bodyweight', loadModel: 'reps_only', trackingMode: 'duration' });
  const plan = { targetRpe: 8, restSeconds: 0, warmup: false };
  const template = await send('POST', '/api/templates', { name: 'Record day', exercises: [
    { exerciseId: press.id, sourceName: press.name, sets: [{ ...plan, repMin: 5, repMax: 8 }] },
    { exerciseId: plank.id, sourceName: plank.name, sets: [{ ...plan, repMin: 45, repMax: 60 }] }
  ] });
  const saved: string[] = [];
  try {
    // An earlier workout sets the bar: 60 kg × 8, and a one-second hold.
    const first = await send('POST', '/api/workouts', { templateId: template.id });
    saved.push(first.id);
    const earlier = await send('PUT', `/api/workouts/${first.id}`, { note: null, revision: first.revision, idempotencyId: null,
      exercises: first.exercises.map((row: Row, index: number) => ({ ...row, nameSnapshot: row.name, sets: [{ id: row.sets[0].id, done: true, warmup: false, rpe: null,
        ...(index === 0 ? { weightKg: 60, reps: 8 } : { weightKg: null, reps: null, durationSeconds: 1 }) }] })) });
    const baseline = await send('POST', `/api/workouts/${first.id}/finish`, { revision: earlier.revision, mutationId: crypto.randomUUID(), finishedAt: new Date().toISOString() });
    expect(baseline.prCount).toBe(0);

    const second = await send('POST', '/api/workouts', { templateId: template.id });
    saved.push(second.id);
    await page.goto('/');
    const sheet = page.getByRole('dialog', { name: 'Record day', exact: true });
    await expect(sheet).toBeVisible();
    const note = sheet.getByRole('status');

    // One rep: far from a strength best, but more weight than ever.
    await sheet.getByRole('spinbutton', { name: `${press.name} set 1 weight`, exact: true }).fill('62.5');
    const reps = sheet.getByRole('spinbutton', { name: `${press.name} set 1 reps`, exact: true });
    await reps.fill('1');
    await reps.blur();
    await page.setViewportSize({ width: 390, height: 844 });
    await sheet.getByRole('button', { name: `Log ${press.name} set 1`, exact: true }).click();
    await expect(note.filter({ hasText: 'New heaviest weight' })).toContainText(/62\.5\skg\s×\s1/);
    // It stands over the workout's name and clock: no tab, exercise name, set or button is under it.
    expect(await sheet.locator('.workout-celebration').evaluate(element => {
      const box = element.getBoundingClientRect();
      return [...element.closest('.workout-sheet')!.querySelectorAll('button, .workout-exercise-strip-container, .workout-page')].filter(other => {
        const at = other.getBoundingClientRect();
        return at.width > 0 && at.left < box.right && at.right > box.left && at.top < box.bottom && at.bottom > box.top;
      }).map(other => other.getAttribute('aria-label') ?? other.className);
    })).toEqual([]);
    await page.setViewportSize({ width: 1440, height: 1000 });

    // The tick stops the running timer, so the time it announces was never typed.
    await sheet.locator('.time-cell input').click();
    await page.getByRole('dialog', { name: 'Set duration' }).getByRole('button', { name: /^Start .* timer$/ }).click();
    await expect(sheet.getByRole('textbox', { name: /time left$/ })).toHaveValue(/^0:5[0-7]$/, { timeout: 15000 });
    await sheet.getByRole('button', { name: `Log ${plank.name} set 1`, exact: true }).click();
    await expect(note.filter({ hasText: 'New longest hold' })).toContainText(/0:0[3-9]|0:10/);

    await expect.poll(async () => {
      const current = await (await page.request.get(`/api/workouts/${second.id}`)).json();
      return current.exercises.every((row: { sets: { done: boolean }[] }) => row.sets[0].done);
    }).toBe(true);
    const current = await (await page.request.get(`/api/workouts/${second.id}`)).json();
    const finished = await send('POST', `/api/workouts/${second.id}/finish`, { revision: current.revision, mutationId: crypto.randomUUID(), finishedAt: new Date().toISOString() });
    expect(finished.prCount).toBe(2);
    // The open page hears it and swaps the workout for its summary, a step back in history that would cancel a page load begun meanwhile.
    await expect(sheet.getByText('Workout complete', { exact: true })).toBeVisible({ timeout: 30000 });

    await page.goto('/');
    await page.locator('.history-row').filter({ hasText: '2 PRs' }).click();
    const detail = page.getByRole('dialog', { name: 'Record day', exact: true });
    await expect(detail.getByText('2 personal bests')).toBeVisible();
    await expect(detail.locator('.session-exercise-best')).toHaveText([/Heaviest\s62\.5\skg$/, /Longest\s0:\d\d$/]);
    await expect(detail.locator('.pr-set-tag')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  } finally {
    const active = await page.request.get('/api/workouts/active');
    const open = active.ok() ? await active.json().catch(() => null) : null;
    if (open?.active) await page.request.post(`/api/workouts/${open.id}/discard`, { headers });
    for (const id of saved) await page.request.delete(`/api/workouts/${id}`, { headers });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
    for (const exercise of [press, plank]) await page.request.delete(`/api/exercises/custom/${exercise.id}`, { headers });
    await page.request.put('/api/preferences', { headers, data: bootstrap.preferences });
  }
});
