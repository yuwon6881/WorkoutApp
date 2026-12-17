import { expect, test } from '@playwright/test';
import { signIn } from './signIn';

/// A rest is one server deadline counted by two devices. A phone whose own clock is wrong must still
/// show the second everyone else does, and its own changes must land where the server expects them.
test('a phone with a wrong clock counts the shared rest on the right second', async ({ page }, info) => {
  await page.addInitScript(() => {
    const real = Date;
    const skewed = class extends real {
      constructor(...values: unknown[]) {
        if (values.length === 0) super(real.now() - 5_000);
        else super(...values as [number]);
      }
      static now() { return real.now() - 5_000; }
    };
    window.Date = skewed as DateConstructor;
  });
  await signIn(page, 'e2e-lifter');
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const active = await (await page.request.get('/api/workouts/active')).json();
  if (active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers });
  const catalog = await (await page.request.get('/api/exercises')).json();
  const bench = catalog.find((exercise: { name: string }) => exercise.name === 'Barbell bench press') ?? catalog[0];
  const template = await page.request.post('/api/templates', { headers, data: {
    name: `Rest clock ${info.project.name} ${Date.now()}`, focus: '', note: '',
    exercises: [{ exerciseId: bench.id, sourceName: bench.name, sets: [1, 2].map(() => ({ repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90 })) }]
  } });
  expect(template.ok(), await template.text()).toBeTruthy();
  const templateId = (await template.json()).id as string;
  let sessionId: string | undefined;
  try {
    const session = await (await page.request.post('/api/workouts', { headers, data: { templateId } })).json();
    sessionId = session.id;
    const current = async () => (await page.request.get(`/api/workouts/${sessionId}`)).json();
    await page.goto('/');
    await expect(page.getByRole('dialog', { name: session.name, exact: true })).toBeVisible();

    const logged = await page.request.patch(`/api/workouts/${sessionId}/sets/${session.exercises[0].sets[0].id}`, { headers, data: {
      revision: session.revision, mutationId: crypto.randomUUID(), weightKg: 60, reps: 9, done: true,
      rest: { action: 'start', seconds: 90, generation: crypto.randomUUID(), originDeviceId: 'watch', occurredAt: new Date().toISOString() }
    } });
    expect(logged.ok(), await logged.text()).toBeTruthy();
    const longer = page.getByRole('button', { name: 'Add 30 seconds of rest', exact: true }).filter({ visible: true }).first();
    await expect(longer).toBeVisible({ timeout: 8000 });

    /// How far the shown countdown is from the server's deadline, in seconds; 0 to 1 is the second being shown.
    const gap = async () => {
      const deadline = Date.parse((await current()).rest.deadlineUtc);
      const shown = await page.locator('.rest-clock-value, .rest-dock-value').filter({ visible: true }).first().innerText();
      const [minutes, seconds] = shown.split(':').map(Number);
      return minutes * 60 + seconds - (deadline - Date.now()) / 1000;
    };
    await expect.poll(gap).toBeGreaterThan(-0.3);
    expect(await gap()).toBeLessThan(1.4);

    const before = Date.parse((await current()).rest.deadlineUtc);
    await longer.click();
    await expect.poll(async () => Date.parse((await current()).rest.deadlineUtc) - before).toBe(30_000);
    await expect.poll(gap).toBeGreaterThan(-0.3);
    expect(await gap()).toBeLessThan(1.4);
  } finally {
    if (sessionId) await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
    await page.request.delete(`/api/templates/${templateId}`, { headers });
  }
});
