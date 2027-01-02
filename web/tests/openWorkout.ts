import { expect, type Page } from '@playwright/test';
import { signIn } from './signIn';

type Reply = { active?: boolean; id: string; exercises: { sets: { weightKg: number | null }[] }[] };

/// Runs a test inside an open workout of one press whose first set already reads 70 kg here and on the server.
export async function withOpenWorkout(page: Page, project: string, run: (names: { workout: string; press: string }, weightOnServer: () => Promise<number | null>) => Promise<void>,
  { sets = 1, restSeconds = 0 } = {}) {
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
    { exerciseId: exercise.id, sourceName: press, sets: Array.from({ length: sets }, () => ({ repMin: 5, repMax: 8, targetRpe: 8, restSeconds, warmup: false })) }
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

/// A phone's storage takes its time; this computer's is too quick to be caught halfway. Takes effect
/// at the next page load.
export async function slowDeviceStorage(page: Page, ms: number) {
  await page.addInitScript(delay => {
    const request = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>;
    Object.defineProperty(navigator.locks, 'request', { value: async (name: string, ...rest: unknown[]) => {
      if (name.startsWith('workout-recovery-write:')) await new Promise(resolve => setTimeout(resolve, delay));
      return request(name, ...rest);
    } });
  }, ms);
}
