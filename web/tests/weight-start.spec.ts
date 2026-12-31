import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';

type Session = { id: string; name: string; revision: number; exercises: { sets: { id: string }[] }[] };
type Gyms = { activeId: string; profiles: { id: string; name: string }[] };

/// One account's machine and the days made for it, sent straight to the server and put back afterwards.
async function withMachine(page: Page, name: string, run: (kit: {
  machine: string; send: <T>(path: string, data?: object) => Promise<T>; day: (label: string, ...rows: object[][]) => Promise<string>;
}) => Promise<void>) {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const send = async <T>(path: string, data: object = {}) => {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBeTruthy();
    return await response.json().catch(() => null) as T;
  };
  const discardOpen = async () => {
    const open = await (await page.request.get('/api/workouts/active')).json().catch(() => null) as Session | null;
    if (open) await page.request.post(`/api/workouts/${open.id}/discard`, { headers });
  };
  await discardOpen();
  const machine = `${name} ${Date.now().toString(36)}`;
  const { id } = await send<{ id: string }>('/api/exercises/custom', { name: machine, muscle: 'Back', equipment: 'Machine', loadModel: 'external', weightBasis: 'total' });
  const days: string[] = [];
  const day = async (label: string, ...rows: object[][]) => {
    const made = await send<{ id: string }>('/api/templates', { name: `${label} ${machine}`, focus: '', note: '',
      exercises: rows.map(sets => ({ exerciseId: id, sourceName: machine, sets })) });
    days.push(made.id);
    return made.id;
  };
  try {
    await run({ machine, send, day });
  } finally {
    await discardOpen();
    for (const made of days) await page.request.delete(`/api/templates/${made}`, { headers });
    await page.request.delete(`/api/exercises/custom/${id}`, { headers });
  }
}

const sets = (reps: number, targetRpe: number) => [{ repMin: reps, repMax: reps, targetRpe, restSeconds: 0 }];

test('the second row of a movement never done before takes its weight from the set logged in the first', async ({ page }) => {
  await withMachine(page, 'Two row fly', async ({ machine, send, day }) => {
    const session = await send<Session>('/api/workouts', { templateId: await day('Pull', sets(20, 10), sets(10, 10)) });
    await page.goto('/');
    const sheet = page.getByRole('dialog', { name: session.name, exact: true });
    const weight = sheet.getByRole('spinbutton', { name: `${machine} set 1 weight`, exact: true });
    const shown = () => weight.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
    const rows = sheet.getByRole('tab', { name: new RegExp(`^${machine}, `) });
    await rows.nth(1).click();
    await expect.poll(shown).toEqual(['']);

    await rows.nth(0).click();
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect.poll(shown).toEqual(['']);
    await weight.fill('19');
    await weight.blur();
    await sheet.getByRole('button', { name: `Log ${machine} set 1`, exact: true }).click();
    await rows.nth(1).click();
    await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
    // Twenty reps to failure with 19 kg is ten with about 24 kg.
    await expect.poll(shown).toEqual(['24']);
  });
});

test('a machine used for the first time at a gym starts from the gym it was last done at', async ({ page }) => {
  await withMachine(page, 'Travelling row', async ({ machine, send, day }) => {
    const gyms = await (await page.request.get('/api/gyms')).json() as Gyms;
    const gym = `Away ${machine}`;
    const tens = await day('Tens', sets(10, 7));
    const done = await send<Session>('/api/workouts', { templateId: tens });
    const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
    const logged = await page.request.patch(`/api/workouts/${done.id}/sets/${done.exercises[0].sets[0].id}`, { headers,
      data: { revision: done.revision, mutationId: crypto.randomUUID(), weightKg: 110, reps: 10, rpe: 8, rir: '2', done: true } });
    expect(logged.ok(), await logged.text()).toBeTruthy();
    await send(`/api/workouts/${done.id}/finish`, { revision: (await logged.json() as Session).revision });
    const away = (await send<Gyms>('/api/gyms', { name: gym })).profiles.find(profile => profile.name === gym)!.id;
    try {
      await send(`/api/gyms/${away}/activate`);
      const session = await send<Session>('/api/workouts', { templateId: await day('Fives', sets(5, 9)) });
      await page.goto('/');
      const sheet = page.getByRole('dialog', { name: session.name, exact: true });
      await expect(sheet.getByRole('spinbutton', { name: `${machine} set 1 weight`, exact: true })).toHaveValue('127.5');
      await sheet.getByRole('button', { name: 'Targets', exact: true }).click();
      const targets = page.getByRole('dialog', { name: `${machine} targets`, exact: true });
      await expect(targets.getByText('From another gym', { exact: true })).toBeVisible();
      await expect(targets.getByText('110 kg × 10 · 2 RIR', { exact: true })).toBeVisible();
      await send(`/api/workouts/${session.id}/discard`);
    } finally {
      await page.request.post(`/api/gyms/${gyms.activeId}/activate`, { headers });
      await page.request.delete(`/api/gyms/${away}`, { headers });
    }
  });
});
