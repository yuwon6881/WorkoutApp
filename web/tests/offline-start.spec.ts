import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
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
    await expect(workout).toContainText('Workout complete');
    await expect(workout).toContainText('Finished on this device. Waiting to sync.');
    await expect.poll(async () => (await deviceCopy(page, sessionId!))?.finishing, { timeout: 15000 }).toBe(true);
    // Phone sheets hide a footer holding only Done (surfaces.css), so the header's close button works across viewports.
    await workout.getByRole('button', { name: 'Close dialog', exact: true }).click();
    const waiting = page.getByRole('region', { name: 'Finished workout', exact: true });
    await expect(waiting).toContainText('Syncs when you’re back online.');
    await context.setOffline(false);
    await expect.poll(async () => {
      const saved = await page.request.get(`/api/workouts/${sessionId}`);
      if (!saved.ok()) return null;
      const session = await saved.json();
      return [session.active, session.exercises[0]?.sets[0]?.done];
    }, { timeout: 30000 }).toEqual([false, true]);
    await expect(waiting).toHaveCount(0);
    await expect.poll(() => deviceCopy(page, sessionId!), { timeout: 15000 }).toBeNull();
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
    await expect(workout).toContainText('too old to sync', { timeout: 30000 });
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
    await expect(workout).toContainText('Another workout is open', { timeout: 30000 });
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

/** Creates a one-exercise workout, makes it next, and waits for this device to hold its prepared copy. */
async function preparedWorkout(page: Page, name: string, setCount: number) {
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const catalog = await (await page.request.get('/api/exercises')).json();
  const exercise = catalog.find((row: { slug: string }) => row.slug === 'barbell-bench-press') ?? catalog[0];
  const response = await page.request.post('/api/templates', { headers, data: {
    name, exercises: [{ exerciseId: exercise.id, sourceName: exercise.name,
      sets: Array.from({ length: setCount }, () => ({ repMin: 8, repMax: 8, targetRpe: 8, restSeconds: 0 })) }]
  } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const template = await response.json();
  const activated = await page.request.post(`/api/templates/${template.id}/active`, { headers, data: { active: true, revision: template.revision } });
  expect(activated.ok(), await activated.text()).toBeTruthy();
  await page.reload();
  await expect.poll(() => page.evaluate(id => JSON.parse(localStorage.getItem('workout-prepared-next-v1') ?? 'null')?.session.templateId === id,
    template.id), { timeout: 20000 }).toBeTruthy();
  const sessionId: string = await page.evaluate(() => JSON.parse(localStorage.getItem('workout-prepared-next-v1')!).session.id);
  return { headers, exercise, template, sessionId };
}

/** Opens a set row's delete tray with a real thumb swipe, as the touch layout requires. */
async function swipeOpen(page: Page, row: Locator) {
  const cdp = await page.context().newCDPSession(page);
  const box = (await row.boundingBox())!;
  const from = { x: box.x + box.width - 24, y: box.y + box.height / 2 };
  const to = { x: from.x - 56, y: from.y + 10 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let step = 1; step <= 8; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove',
      touchPoints: [{ x: from.x + ((to.x - from.x) * step) / 8, y: from.y + ((to.y - from.y) * step) / 8 }] });
    await page.waitForTimeout(10);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

type DeviceCopy ={ pausedAt: string | null; sets: boolean[]; finishing: boolean };

/** Reads this device's recovery copy of one workout. */
function deviceCopy(page: Page, sessionId: string) {
  return page.evaluate(id => new Promise<DeviceCopy | null>(resolve => {
    const open = indexedDB.open('workout-recovery');
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const read = open.result.transaction('active-sessions').objectStore('active-sessions').getAll();
      read.onerror = () => resolve(null);
      read.onsuccess = () => {
        const rows = read.result as Array<{ sessionId: string; operations: Array<{ type: string }>;
          draft: { pausedAt: string | null; exercises: Array<{ sets: Array<{ done: boolean }> }> } }>;
        const record = rows.find(row => row.sessionId === id);
        resolve(record ? { pausedAt: record.draft.pausedAt, sets: record.draft.exercises[0]?.sets.map(set => set.done) ?? [],
          finishing: record.operations.some(operation => operation.type === 'finish') } : null);
      };
    };
  }), sessionId);
}

test('offline: pause, a removed set and quitting the app all survive and sync once', async ({ page, context }, info) => {
  await signIn(page);
  const name = `Offline lifecycle ${info.project.name}`;
  const { headers, exercise, template, sessionId } = await preparedWorkout(page, name, 3);
  try {
    await waitForServiceWorker(page);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.next-workout-hero').getByRole('button', { name: /start/i }).click();
    const workout = page.getByRole('dialog', { name, exact: true });
    await workout.getByRole('button', { name: 'Start workout', exact: true }).click();

    await workout.getByRole('button', { name: `Log ${exercise.name} set 1`, exact: true }).click();
    const remove = workout.getByRole('button', { name: `Remove ${exercise.name} set 3`, exact: true });
    if (info.project.name === 'touch') await swipeOpen(page, workout.locator('.workout-set-swipe')
      .filter({ has: page.getByRole('spinbutton', { name: `${exercise.name} set 3 reps`, exact: true }) }));
    if (info.project.name === 'touch') {
      await expect(remove).toBeVisible();
      await page.waitForTimeout(350);
      const target = (await remove.boundingBox())!;
      await page.touchscreen.tap(target.x + target.width / 2, target.y + target.height / 2);
    } else await remove.click();
    await expect(workout.getByText('Set 3 removed.')).toBeVisible();
    await workout.getByRole('button', { name: 'Pause workout', exact: true }).click();
    await expect.poll(async () => (await deviceCopy(page, sessionId))?.sets, { timeout: 15000 }).toEqual([true, false]);
    await expect.poll(async () => (await deviceCopy(page, sessionId))?.pausedAt ?? null, { timeout: 15000 }).not.toBeNull();
    await page.waitForTimeout(2000);

    // Quit while offline and paused: the reopened app shows the same paused workout.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(workout.getByRole('button', { name: 'Resume workout', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(workout.getByRole('button', { name: `Unlog ${exercise.name} set 1`, exact: true })).toBeVisible();
    await expect(workout.getByRole('button', { name: `Remove ${exercise.name} set 3`, exact: true })).toHaveCount(0);

    await workout.getByRole('button', { name: 'Resume workout', exact: true }).click();
    await workout.getByRole('button', { name: `Log ${exercise.name} set 2`, exact: true }).click();
    await expect.poll(() => deviceCopy(page, sessionId), { timeout: 15000 }).toMatchObject({ sets: [true, true], pausedAt: null });
    await workout.getByRole('button', { name: 'Finish workout', exact: true }).click();
    await page.getByRole('dialog', { name: 'Finish your workout?', exact: true }).getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(workout).toContainText('Workout complete');
    await expect(workout).toContainText('Finished on this device. Waiting to sync.');
    await expect.poll(async () => (await deviceCopy(page, sessionId))?.finishing, { timeout: 15000 }).toBe(true);

    // Quit again after finishing offline, then reconnect with the app open.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('region', { name: 'Finished workout', exact: true })).toContainText(name, { timeout: 15000 });
    await expect(workout).toHaveCount(0);
    await context.setOffline(false);
    await expect.poll(async () => {
      const saved = await page.request.get(`/api/workouts/${sessionId}`);
      if (!saved.ok()) return null;
      const session = await saved.json();
      return { active: session.active, sets: session.exercises[0]?.sets.map((set: { done: boolean }) => set.done), paused: session.pausedSeconds >= 2 };
    }, { timeout: 30000 }).toEqual({ active: false, sets: [true, true], paused: true });
    await expect.poll(() => deviceCopy(page, sessionId), { timeout: 15000 }).toBeNull();
  } finally {
    await reconnectWithoutApp(page, context);
    await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
    await page.request.delete(`/api/workouts/${sessionId}`, { headers });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
  }
});

test('a sleeping server: Start opens the saved copy and the workout registers once the server wakes', async ({ page, context }, info) => {
  await signIn(page);
  const name = `Sleeping server ${info.project.name}`;
  const { headers, exercise, template, sessionId } = await preparedWorkout(page, name, 2);
  let wake!: () => void;
  const awake = new Promise<void>(resolve => { wake = resolve; });
  try {
    // Every API request waits, as on a cold Cloud Run start, while the device stays online.
    await page.route('**/api/**', async route => { await awake; await route.continue(); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.next-workout-hero').getByRole('button', { name: /start/i }).click();
    const connecting = page.getByRole('dialog', { name: 'Start workout', exact: true });
    await expect(connecting).toContainText('Connecting to load your workout');
    await connecting.getByRole('button', { name: 'Use saved copy', exact: true }).click({ timeout: 10000 });
    const workout = page.getByRole('dialog', { name, exact: true });
    await expect(workout).toContainText('Saved on this device');
    await workout.getByRole('button', { name: 'Start workout', exact: true }).click();
    await workout.getByRole('button', { name: `Log ${exercise.name} set 1`, exact: true }).click();
    await loggedSetIsSaved(page, sessionId);

    wake();
    await expect.poll(async () => {
      const saved = await page.request.get(`/api/workouts/${sessionId}`);
      if (!saved.ok()) return null;
      const session = await saved.json();
      return { active: session.active, sets: session.exercises[0]?.sets.map((set: { done: boolean }) => set.done) };
    }, { timeout: 30000 }).toEqual({ active: true, sets: [true, false] });
    // The launch read that answers late keeps the workout open rather than replacing it.
    await expect(workout.getByRole('button', { name: `Unlog ${exercise.name} set 1`, exact: true })).toBeVisible();
    await workout.getByRole('button', { name: `Log ${exercise.name} set 2`, exact: true }).click();
    await expect.poll(async () => (await (await page.request.get(`/api/workouts/${sessionId}`)).json()).exercises[0].sets[1].done,
      { timeout: 15000 }).toBe(true);
  } finally {
    wake();
    await reconnectWithoutApp(page, context);
    await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
    await page.request.delete(`/api/workouts/${sessionId}`, { headers });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
  }
});

test('a workout opened elsewhere meanwhile never takes over the sheet of one being trained offline', async ({ page, context }, info) => {
  await signIn(page);
  const name = `Trained offline ${info.project.name}`;
  const { headers, exercise, template, sessionId } = await preparedWorkout(page, name, 2);
  let wake!: () => void;
  const awake = new Promise<void>(resolve => { wake = resolve; });
  let otherId: string | undefined;
  try {
    await page.route('**/api/**', async route => { await awake; await route.continue(); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.next-workout-hero').getByRole('button', { name: /start/i }).click();
    await page.getByRole('dialog', { name: 'Start workout', exact: true }).getByRole('button', { name: 'Use saved copy', exact: true }).click({ timeout: 10000 });
    const workout = page.getByRole('dialog', { name, exact: true });
    await workout.getByRole('button', { name: 'Start workout', exact: true }).click();
    await workout.getByRole('button', { name: `Log ${exercise.name} set 1`, exact: true }).click();
    await loggedSetIsSaved(page, sessionId);

    // Another device starts one of its own while this one still waits for the server.
    const other = await page.request.post('/api/workouts', { headers, data: { templateId: null, name: 'Started on the watch' } });
    expect(other.ok(), await other.text()).toBeTruthy();
    otherId = (await other.json()).id;
    wake();
    await expect(workout).toContainText('Another workout is open', { timeout: 30000 });
    await expect(workout.getByRole('button', { name: `Unlog ${exercise.name} set 1`, exact: true })).toBeVisible();
    await workout.getByRole('button', { name: `Log ${exercise.name} set 2`, exact: true }).click();
    await expect.poll(async () => (await deviceCopy(page, sessionId))?.sets, { timeout: 15000 }).toEqual([true, true]);

    // Once the other one is out of the way, both sets arrive in the workout they were logged in.
    expect((await page.request.post(`/api/workouts/${otherId}/discard`, { headers })).ok()).toBeTruthy();
    otherId = undefined;
    // Set 2 also sends itself a moment after it was logged; when that is the one to land, nothing is left to retry.
    await workout.getByRole('button', { name: 'Retry sync', exact: true }).click({ timeout: 5000 }).catch(() => undefined);
    await expect.poll(async () => {
      const saved = await page.request.get(`/api/workouts/${sessionId}`);
      if (!saved.ok()) return null;
      const session = await saved.json();
      return { active: session.active, sets: session.exercises[0]?.sets.map((set: { done: boolean }) => set.done) };
    }, { timeout: 30000 }).toEqual({ active: true, sets: [true, true] });
  } finally {
    wake();
    await reconnectWithoutApp(page, context);
    if (otherId) await page.request.post(`/api/workouts/${otherId}/discard`, { headers });
    await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
    await page.request.delete(`/api/workouts/${sessionId}`, { headers });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
  }
});
