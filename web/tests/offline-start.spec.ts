import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { signIn } from './signIn';

/** Waits until the device's recovery copy holds the logged set, so a reload cannot outrun the write. */
async function loggedSetIsSaved(page: Page, sessionId: string) {
  await expect.poll(() => page.evaluate(id => new Promise<boolean>(resolve => {
    const open = indexedDB.open('workout-recovery');
    open.onerror = () => resolve(false);
    open.onsuccess = () => {
      const read = open.result.transaction('active-sessions').objectStore('active-sessions').getAll();
      read.onerror = () => resolve(false);
      read.onsuccess = () => resolve((read.result as Array<{ sessionId: string; draft: { exercises: Array<{ sets: Array<{ done: boolean }> }> } }>)
        .some(record => record.sessionId === id && record.draft.exercises[0]?.sets[0]?.done === true));
    };
  }), sessionId), { timeout: 15000 }).toBe(true);
}

/** Leaves the app before reconnecting, so cleanup cannot race a pending start that would sync. */
async function reconnectWithoutApp(page: Page, context: BrowserContext) {
  await page.goto('about:blank');
  await context.setOffline(false);
}

/** Installing the service worker precaches the static shell, which can exceed 5s on a busy runner. */
async function waitForServiceWorker(page: Page) {
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 20000 }).toBeTruthy();
}

test('returning lifter can open Start while the launch response is pending', async ({ page }, info) => {
  await signIn(page);
  await page.evaluate(() => localStorage.removeItem('workout-launch-snapshot'));
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/bootstrap/launch', async route => { await wait; await route.continue(); });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    const start = page.getByRole('button', { name: 'Start workout', exact: true });
    await expect(start).toBeVisible();
    expect((await start.boundingBox())?.height).toBeGreaterThanOrEqual(info.project.name === 'touch' ? 44 : 36);
    await start.click();
    await expect(page.getByRole('dialog', { name: 'Start workout', exact: true })).toContainText('Connecting to load your workout');
    await page.screenshot({ path: info.outputPath('launch-connecting.png') });
  } finally { release(); }
  await expect(page.getByText('Connecting to load your workout')).toHaveCount(0);
});

test('prepared workout starts, survives a cold offline reload and syncs a finished set', async ({ page, context }, info) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const name = `Offline workout ${info.project.name}`;
  const catalog = await (await page.request.get('/api/exercises')).json();
  const exercise = catalog.find((row: { slug: string }) => row.slug === 'barbell-bench-press') ?? catalog[0];
  const response = await page.request.post('/api/templates', { headers, data: {
    name, exercises: [{ exerciseId: exercise.id, sourceName: exercise.name, restSeconds: 90, sets: [{ repMin: 8, repMax: 8, targetRpe: 8, restSeconds: 90 }] }]
  } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const template = await response.json();
  let sessionId: string | undefined;
  try {
    const activated = await page.request.post(`/api/templates/${template.id}/active`, {
      headers, data: { active: true, revision: template.revision }
    });
    expect(activated.ok(), await activated.text()).toBeTruthy();
    await page.reload();
    await expect.poll(() => page.evaluate(id => {
      const saved = JSON.parse(localStorage.getItem('workout-prepared-next-v1') ?? 'null');
      return saved?.session.templateId === id ? saved.session.id as string : null;
    }, template.id)).not.toBeNull();
    sessionId = await page.evaluate(() => JSON.parse(localStorage.getItem('workout-prepared-next-v1')!).session.id);
    await waitForServiceWorker(page);

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.next-workout-hero').getByRole('button', { name: /start/i }).click();
    const workout = page.getByRole('dialog', { name, exact: true });
    await expect(workout).toContainText('Saved on this device');
    await expect(workout).toContainText('8 · 2 RIR');
    await expect(workout).toContainText('Rest 1m 30s');
    await workout.getByRole('button', { name: 'Start workout', exact: true }).click();
    await workout.getByRole('button', { name: `Log ${exercise.name} set 1`, exact: true }).click();
    await loggedSetIsSaved(page, sessionId!);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(workout.getByRole('button', { name: `Unlog ${exercise.name} set 1`, exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('offline-logger.png') });

    await workout.getByRole('button', { name: 'Finish workout', exact: true }).click();
    await page.getByRole('dialog', { name: 'Finish your workout?', exact: true }).getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(workout).toContainText('Finished on this device');
    await workout.getByRole('button', { name: 'Minimize workout' }).click();
    await expect(page.getByText('Workout finished. Waiting to sync.', { exact: true })).toBeVisible();
    await context.setOffline(false);
    await expect.poll(async () => {
      const saved = await page.request.get(`/api/workouts/${sessionId}`);
      if (!saved.ok()) return null;
      const session = await saved.json();
      return [session.active, session.exercises[0]?.sets[0]?.done];
    }, { timeout: 30000 }).toEqual([false, true]);
    await expect(page.getByRole('button', { name: 'Minimize workout' })).toHaveCount(0);
  } finally {
    await reconnectWithoutApp(page, context);
    if (sessionId) {
      await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
      await page.request.delete(`/api/workouts/${sessionId}`, { headers });
    }
    await page.request.delete(`/api/templates/${template.id}`, { headers });
  }
});

test('an offline start the server refuses keeps its message and can still be discarded', async ({ page, context }, info) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const name = `Refused offline workout ${info.project.name}`;
  const catalog = await (await page.request.get('/api/exercises')).json();
  const exercise = catalog.find((row: { slug: string }) => row.slug === 'barbell-bench-press') ?? catalog[0];
  const response = await page.request.post('/api/templates', { headers, data: {
    name, exercises: [{ exerciseId: exercise.id, sourceName: exercise.name, sets: [{ repMin: 8, repMax: 8, targetRpe: 8, restSeconds: 0 }] }]
  } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const template = await response.json();
  let sessionId: string | undefined;
  try {
    const activated = await page.request.post(`/api/templates/${template.id}/active`, {
      headers, data: { active: true, revision: template.revision }
    });
    expect(activated.ok(), await activated.text()).toBeTruthy();
    await page.reload();
    await expect.poll(() => page.evaluate(id => JSON.parse(localStorage.getItem('workout-prepared-next-v1') ?? 'null')?.session.templateId === id,
      template.id), { timeout: 20000 }).toBeTruthy();
    sessionId = await page.evaluate(() => JSON.parse(localStorage.getItem('workout-prepared-next-v1')!).session.id);
    await waitForServiceWorker(page);

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.next-workout-hero').getByRole('button', { name: /start/i }).click();
    const workout = page.getByRole('dialog', { name, exact: true });
    await workout.getByRole('button', { name: 'Start workout', exact: true }).click();
    await workout.getByRole('button', { name: `Log ${exercise.name} set 1`, exact: true }).click();
    await loggedSetIsSaved(page, sessionId!);

    // The saved plan expired on the server, so this start can never sync.
    await page.route('**/api/workouts/prepared/*/start', route => route.fulfill({ status: 410, contentType: 'application/json',
      body: JSON.stringify({ message: 'This saved workout is too old to sync. Your log is still on this device.' }) }));
    await context.setOffline(false);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(workout).toContainText('too old to sync', { timeout: 30000 });
    await expect(workout.getByRole('button', { name: 'Copy log', exact: true })).toBeVisible();
    await expect(workout.getByRole('button', { name: 'Download log', exact: true })).toBeVisible();
    await workout.getByRole('button', { name: 'Copy log', exact: true }).click();
    await expect(workout.getByText(/Workout log copied|Workout log text/).or(workout.getByRole('textbox', { name: 'Workout log text' }))).toBeVisible();
    await workout.getByRole('button', { name: 'Workout options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Discard workout', exact: true }).click();
    const confirmDialog = page.getByRole('dialog', { name: 'Discard this workout?', exact: true });
    await confirmDialog.getByRole('button', { name: 'Discard workout', exact: true }).click();
    await expect(workout).toHaveCount(0, { timeout: 15000 });
    // Nothing is left on the device to reopen or block the next start.
    await page.reload();
    await expect(page.locator('.next-workout-hero')).toBeVisible();
    await expect(workout).toHaveCount(0);
  } finally {
    await reconnectWithoutApp(page, context);
    if (sessionId) await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
  }
});

test('a 409 offline-start refusal offers Retry sync and syncs once the blocker clears', async ({ page, context }, info) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const name = `Retry offline workout ${info.project.name}`;
  const catalog = await (await page.request.get('/api/exercises')).json();
  const exercise = catalog.find((row: { slug: string }) => row.slug === 'barbell-bench-press') ?? catalog[0];
  const response = await page.request.post('/api/templates', { headers, data: {
    name, exercises: [{ exerciseId: exercise.id, sourceName: exercise.name, sets: [{ repMin: 8, repMax: 8, targetRpe: 8, restSeconds: 0 }] }]
  } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const template = await response.json();
  let sessionId: string | undefined;
  try {
    const activated = await page.request.post(`/api/templates/${template.id}/active`, {
      headers, data: { active: true, revision: template.revision }
    });
    expect(activated.ok(), await activated.text()).toBeTruthy();
    await page.reload();
    await expect.poll(() => page.evaluate(id => JSON.parse(localStorage.getItem('workout-prepared-next-v1') ?? 'null')?.session.templateId === id,
      template.id), { timeout: 20000 }).toBeTruthy();
    sessionId = await page.evaluate(() => JSON.parse(localStorage.getItem('workout-prepared-next-v1')!).session.id);
    await waitForServiceWorker(page);

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.next-workout-hero').getByRole('button', { name: /start/i }).click();
    const workout = page.getByRole('dialog', { name, exact: true });
    await workout.getByRole('button', { name: 'Start workout', exact: true }).click();
    await workout.getByRole('button', { name: `Log ${exercise.name} set 1`, exact: true }).click();
    await loggedSetIsSaved(page, sessionId!);

    let blocked = true;
    await page.route('**/api/workouts/prepared/*/start', async route => {
      if (blocked) {
        await route.fulfill({ status: 409, contentType: 'application/json',
          body: JSON.stringify({ message: 'Another workout is open. Finish it on the device where it was started, then retry sync here.' }) });
      } else {
        await route.continue();
      }
    });
    await context.setOffline(false);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(workout).toContainText('Another workout is open', { timeout: 30000 });
    const retry = workout.getByRole('button', { name: 'Retry sync', exact: true });
    await expect(retry).toBeVisible();
    blocked = false;
    await retry.click();
    await expect.poll(async () => (await page.request.get(`/api/workouts/${sessionId}`)).ok(), { timeout: 30000 }).toBe(true);
    await expect(retry).toHaveCount(0);
  } finally {
    await reconnectWithoutApp(page, context);
    if (sessionId) await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
  }
});

test('online, the preview waits during loading, offers the saved copy when slow, and falls back when live fails', async ({ page, context }, info) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const name = `Preview fallback ${info.project.name}`;
  const catalog = await (await page.request.get('/api/exercises')).json();
  const exercise = catalog.find((row: { slug: string }) => row.slug === 'barbell-bench-press') ?? catalog[0];
  const response = await page.request.post('/api/templates', { headers, data: {
    name, exercises: [{ exerciseId: exercise.id, sourceName: exercise.name, restSeconds: 120, sets: [{ repMin: 8, repMax: 8, targetRpe: 8, restSeconds: 120 }] }]
  } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const template = await response.json();
  let sessionId: string | undefined;
  let releaseTemplate: (() => void) | null = null;
  try {
    const activated = await page.request.post(`/api/templates/${template.id}/active`, {
      headers, data: { active: true, revision: template.revision }
    });
    expect(activated.ok(), await activated.text()).toBeTruthy();
    await page.reload();
    await expect.poll(() => page.evaluate(id => JSON.parse(localStorage.getItem('workout-prepared-next-v1') ?? 'null')?.session.templateId === id,
      template.id), { timeout: 20000 }).toBeTruthy();
    sessionId = await page.evaluate(() => JSON.parse(localStorage.getItem('workout-prepared-next-v1')!).session.id);

    // Hold the live plan read: while loading, the preview waits instead of jumping to the saved copy.
    const held = new Promise<void>(resolve => { releaseTemplate = resolve; });
    await page.route(`**/api/templates/${template.id}`, async route => {
      await held;
      await route.fulfill({ status: 503, body: 'Service unavailable' });
    });
    await page.locator('.next-workout-hero').getByRole('button', { name: /start/i }).click();
    const preview = page.getByRole('dialog', { name, exact: true });
    await expect(preview.locator('.workout-day-skeleton-card').first()).toBeVisible();
    await expect(preview).not.toContainText('Saved on this device');
    await expect(preview.getByRole('button', { name: 'Start workout', exact: true })).toBeDisabled();
    // After a slow wait, the preview offers the saved copy without abandoning the live request.
    await expect(preview.getByRole('button', { name: 'Use saved copy', exact: true })).toBeVisible({ timeout: 8000 });
    // Failing the live read falls back straight to the saved copy with its reps and rest.
    releaseTemplate?.();
    releaseTemplate = null;
    await expect(preview).toContainText('Saved on this device', { timeout: 15000 });
    await expect(preview).toContainText('8 · 2 RIR');
    await expect(preview).toContainText('Rest 2m');
    await preview.getByRole('button', { name: 'Start workout', exact: true }).click();
    await expect(page.getByRole('dialog', { name, exact: true }).getByRole('button', { name: `Log ${exercise.name} set 1`, exact: true })).toBeVisible();
    // The start registers with the server as soon as it is reachable.
    await expect.poll(async () => (await page.request.get(`/api/workouts/${sessionId}`)).ok(), { timeout: 30000 }).toBe(true);
  } finally {
    releaseTemplate?.();
    await reconnectWithoutApp(page, context);
    if (sessionId) {
      await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
      await page.request.delete(`/api/workouts/${sessionId}`, { headers });
    }
    await page.request.delete(`/api/templates/${template.id}`, { headers });
  }
});
