import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { signIn } from './signIn';

/// Opens a two-set workout whose first set the watch has just logged, starting a rest of `seconds`.
async function withWatchRest(page: Page, info: TestInfo, seconds: number, check: (rest: {
  longer: ReturnType<Page['getByRole']>;
  deadline: () => Promise<number>;
  shown: () => Promise<number>;
  gap: () => Promise<number>;
}) => Promise<void>) {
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
      rest: { action: 'start', seconds, generation: crypto.randomUUID(), originDeviceId: 'watch', occurredAt: new Date().toISOString() }
    } });
    expect(logged.ok(), await logged.text()).toBeTruthy();
    const longer = page.getByRole('button', { name: 'Add 30 seconds of rest', exact: true }).filter({ visible: true }).first();
    await expect(longer).toBeVisible({ timeout: 8000 });

    const deadline = async () => Date.parse((await current()).rest.deadlineUtc);
    /// The countdown on the page, in seconds.
    const shown = async () => {
      const [minutes, seconds] = (await page.locator('.rest-clock-value, .rest-dock-value').filter({ visible: true }).first().innerText()).split(':').map(Number);
      return minutes * 60 + seconds;
    };
    /// How far that is from the server's deadline, in seconds; 0 to 1 is the second being shown.
    const gap = async () => {
      const endsAt = await deadline();
      return await shown() - (endsAt - Date.now()) / 1000;
    };
    await check({ longer, deadline, shown, gap });
  } finally {
    if (sessionId) await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
    await page.request.delete(`/api/templates/${templateId}`, { headers });
  }
}

/// A rest is one server deadline counted by two devices. A phone whose own clock is wrong must still
/// show the second everyone else does, and its own changes must land where the server expects them.
test('a phone with a wrong clock counts the shared rest on the right second', { tag: '@phone' }, async ({ page }, info) => {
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
  await withWatchRest(page, info, 90, async ({ longer, deadline, gap }) => {
    await expect.poll(gap).toBeGreaterThan(-0.3);
    expect(await gap()).toBeLessThan(1.4);

    const before = await deadline();
    await longer.click();
    await expect.poll(async () => await deadline() - before).toBe(30_000);
    await expect.poll(gap).toBeGreaterThan(-0.3);
    expect(await gap()).toBeLessThan(1.4);
  });
});

/// Each tap moves the clock at once and is saved a moment later. The save of an earlier tap must never put
/// its older rest back on the clock, or the next tap counts from the wrong place and the devices part for good.
test('quick taps on the rest all count, on the phone and on the server', { tag: '@phone' }, async ({ page }, info) => {
  // Storage as slow as a busy phone's: each write holds on for longer than the lifter waits between taps.
  await page.addInitScript(() => {
    const begin = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, options) {
      const transaction = begin.call(this, stores, mode, options);
      if (mode === 'readwrite') {
        const until = performance.now() + 100;
        const store = transaction.objectStore(transaction.objectStoreNames[0]);
        const hold = () => { if (performance.now() < until) store.count().onsuccess = hold; };
        hold();
      }
      return transaction;
    };
  });
  await withWatchRest(page, info, 180, async ({ deadline, shown, gap }) => {
    const before = await deadline();
    // Answers that arrive while the lifter is still tapping, as they do on a phone connection.
    await page.route('**/api/workouts/*/rest', async route => {
      await new Promise(resolve => setTimeout(resolve, 120));
      await route.continue();
    });
    await page.evaluate(async taps => {
      for (const name of taps) {
        const button = [...document.querySelectorAll<HTMLButtonElement>(`button[aria-label="${name}"]`)].find(item => item.getClientRects().length > 0);
        button!.click();
        await new Promise(resolve => setTimeout(resolve, 60));
      }
    }, [...Array<string>(6).fill('Add 30 seconds of rest'), ...Array<string>(2).fill('Take 30 seconds off the rest')]);
    // Six added and two taken off, on the phone's own clock before the server has heard them all.
    const moved = await shown() - (before - Date.now()) / 1000;
    expect(moved).toBeGreaterThan(119.7);
    expect(moved).toBeLessThan(121.4);
    await expect.poll(async () => await deadline() - before, { timeout: 15_000 }).toBe(120_000);
    await expect.poll(gap).toBeGreaterThan(-0.3);
    expect(await gap()).toBeLessThan(1.4);
  });
});
