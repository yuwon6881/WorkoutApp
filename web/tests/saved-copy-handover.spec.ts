import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';

test.use({ actionTimeout: 10000 });

type Reply = { active?: boolean; id: string; exercises: { sets: { weightKg: number | null }[] }[] };

/// Reopens a workout the way a slow connection does: the copy on this device is on screen and can be
/// typed in, and `answer` lets the server's reply through.
async function reopenWithSlowServer(page: Page) {
  let answer!: () => void;
  const answered = new Promise<void>(resolve => { answer = resolve; });
  await page.route('**/api/bootstrap/launch', async route => { await answered; await route.continue().catch(() => undefined); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.recovery-shell')).toHaveCount(1);
  return async () => {
    const reply = page.waitForResponse('**/api/bootstrap/launch');
    answer();
    await (await reply).finished();
  };
}

async function withOpenWorkout(page: Page, project: string, run: (names: { workout: string; press: string }, weightOnServer: () => Promise<number | null>) => Promise<void>) {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const send = async (method: 'POST' | 'DELETE', path: string, data?: object) => {
    const response = await page.request.fetch(path, { method, headers, data });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBeTruthy();
    return response.status() === 204 ? null : response.json().catch(() => null);
  };
  const open = async () => await (await page.request.get('/api/workouts/active')).json().catch(() => null) as Reply | null;
  const left = await open();
  if (left?.active) await send('POST', `/api/workouts/${left.id}/discard`);
  const press = `Handover press ${project} ${Date.now()}`;
  const exercise = await send('POST', '/api/exercises/custom', { name: press, muscle: 'Chest', equipment: 'Barbell', loadModel: 'external' });
  const workout = `Handover day ${project}`;
  const template = await send('POST', '/api/templates', { name: workout, exercises: [
    { exerciseId: exercise.id, sourceName: press, sets: [{ repMin: 5, repMax: 8, targetRpe: 8, restSeconds: 0, warmup: false }] }
  ] });
  try {
    await send('POST', '/api/workouts', { templateId: template.id });
    await page.goto('/');
    const weight = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    await weight.fill('70');
    await weight.blur();
    const weightOnServer = async () => (await open())?.exercises[0].sets[0].weightKg ?? null;
    await expect.poll(weightOnServer).toBe(70);
    await run({ workout, press }, weightOnServer);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const active = await open();
    if (active?.active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
    await page.request.delete(`/api/exercises/custom/${exercise.id}`, { headers });
  }
}

test('a weight being entered when the server answers is kept', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }, weightOnServer) => {
    const answer = await reopenWithSlowServer(page);
    const weight = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    const keypad = page.getByRole('dialog', { name: 'Weight', exact: true });
    await weight.click();
    const touch = info.project.name === 'mobile';
    if (touch) for (const digit of ['5', '5']) await keypad.getByRole('button', { name: digit, exact: true }).click();
    else await weight.pressSequentially('55');
    await answer();
    // Longer than the check that waits for the entry, so an early change of screen would show here.
    await page.waitForTimeout(1500);
    if (touch) {
      await expect(keypad.locator('.reps-entry-value')).toContainText('55');
      await keypad.getByRole('button', { name: 'Done', exact: true }).click();
    } else {
      await expect(weight).toBeFocused();
      await expect(weight).toHaveValue('55');
      await weight.blur();
    }
    await expect(page.locator('.recovery-shell')).toHaveCount(0);
    await expect(weight).toHaveValue('55');
    await expect.poll(weightOnServer).toBe(55);
  });
});

test('a weight entered while the answer is being taken in is kept', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }, weightOnServer) => {
    // A phone's storage takes its time; this computer's is too quick to be caught halfway.
    await page.addInitScript(() => {
      const request = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>;
      Object.defineProperty(navigator.locks, 'request', { value: async (name: string, ...rest: unknown[]) => {
        if (name.startsWith('workout-recovery-write:')) await new Promise(resolve => setTimeout(resolve, 2000));
        return request(name, ...rest);
      } });
    });
    const answer = await reopenWithSlowServer(page);
    const weight = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    // The answer is stored first, and this edit right behind it: the app is confirmed between the two.
    await answer();
    await weight.fill('55');
    await weight.blur();
    await expect(page.locator('.recovery-shell')).toHaveCount(0, { timeout: 20000 });
    await expect.poll(weightOnServer, { timeout: 30000 }).toBe(55);
    await expect(weight).toHaveValue('55');
  });
});
