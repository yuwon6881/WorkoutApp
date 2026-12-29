import { expect, test } from '@playwright/test';
import { signIn } from './signIn';

test.use({ actionTimeout: 15000 });

// Swapping stays possible once a set is logged. It shows the sets it costs, asks again, and touches no other exercise.
test('a swap after a logged set asks a second time and removes that exercise\'s sets only', async ({ page }, info) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const send = async (method: 'GET' | 'POST', path: string, data?: object) => {
    const response = await page.request.fetch(path, { method, headers, data });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBeTruthy();
    return response.status() === 204 ? null : response.json().catch(() => null);
  };
  const left = await send('GET', '/api/workouts/active');
  if (left?.active) await send('POST', `/api/workouts/${left.id}/discard`);
  const stamp = `${info.project.name} ${Date.now()}`;
  const names = { press: `Lost press ${stamp}`, row: `Kept row ${stamp}`, incline: `Taking over ${stamp}` };
  const ids: string[] = [];
  for (const [name, muscle] of [[names.press, 'Chest'], [names.row, 'Back'], [names.incline, 'Chest']])
    ids.push((await send('POST', '/api/exercises/custom', { name, muscle, equipment: 'Barbell', loadModel: 'external' })).id);
  const sets = [1, 2].map(() => ({ repMin: 5, repMax: 8, targetRpe: 8, restSeconds: 0, warmup: false }));
  const template = await send('POST', '/api/templates', { name: `Logged swap ${stamp}`, exercises: [
    { exerciseId: ids[0], sourceName: names.press, sets }, { exerciseId: ids[1], sourceName: names.row, sets }
  ] });
  const session = await send('POST', '/api/workouts', { templateId: template.id });
  const onServer = async () => {
    const now = await send('GET', `/api/workouts/${session.id}`);
    return now.exercises.map((exercise: { name: string; sets: { done: boolean }[] }) => [exercise.name, exercise.sets.map(set => set.done)]);
  };
  try {
    // The row is logged elsewhere first, so the swap has another exercise's work to leave alone.
    const row = session.exercises[1];
    const logged = await page.request.patch(`/api/workouts/${session.id}/sets/${row.sets[0].id}`, { headers,
      data: { revision: session.revision, mutationId: crypto.randomUUID(), weightKg: 50, reps: 8, done: true } });
    expect(logged.ok(), await logged.text()).toBeTruthy();
    await page.goto('/');
    const sheet = page.getByRole('dialog', { name: session.name, exact: true });
    for (const [field, value] of [['weight', '70'], ['reps', '6']]) {
      const input = sheet.getByRole('spinbutton', { name: `${names.press} set 1 ${field}`, exact: true });
      await input.fill(value);
      await input.blur();
    }
    await sheet.getByRole('button', { name: `Log ${names.press} set 1`, exact: true }).click();
    await expect.poll(onServer, { timeout: 15000 }).toEqual([[names.press, [true, false]], [names.row, [true, false]]]);

    const choose = async () => {
      await sheet.getByRole('button', { name: `Actions for ${names.press}`, exact: true }).click();
      const item = page.getByRole('menuitem', { name: /^Swap exercise/ });
      await expect(item).toContainText('Removes 1 logged set');
      await item.click();
      const picker = page.getByRole('dialog', { name: `Swap ${names.press}`, exact: true });
      await picker.getByRole('textbox', { name: 'Search exercises' }).fill(names.incline);
      await picker.getByRole('button', { name: `Swap ${names.incline}`, exact: true }).click();
      const question = page.getByRole('dialog', { name: 'Lose 1 logged set?', exact: true });
      await expect(question).toContainText('× 6');
      return question;
    };

    const first = await choose();
    await page.screenshot({ path: info.outputPath('swap-question.png') });
    await first.getByRole('button', { name: 'Keep my sets', exact: true }).click();
    await expect(first).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: `Unlog ${names.press} set 1`, exact: true })).toBeVisible();
    expect((await onServer())[0]).toEqual([names.press, [true, false]]);

    await (await choose()).getByRole('button', { name: 'Swap and lose sets', exact: true }).click();
    await expect(sheet.getByRole('button', { name: `Log ${names.incline} set 1`, exact: true })).toBeVisible({ timeout: 15000 });
    expect(await onServer()).toEqual([[names.incline, [false, false]], [names.row, [true, false]]]);
  } finally {
    await page.goto('about:blank');
    await page.request.post(`/api/workouts/${session.id}/discard`, { headers });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
    for (const id of ids) await page.request.delete(`/api/exercises/custom/${id}`, { headers });
  }
});
