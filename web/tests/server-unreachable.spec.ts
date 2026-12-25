import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';
import { withOpenWorkout } from './openWorkout';

test.use({ actionTimeout: 10000 });

const isApi = (url: URL) => /^\/(api\/|health)/.test(url.pathname);

/// What the hosting answers while the service is gone: its own page, with a status that reads as
/// "not found". The device stays online throughout. Returns the way back.
async function serverGone(page: Page) {
  await page.route(isApi, route => route.fulfill({ status: 404, contentType: 'text/html; charset=UTF-8',
    body: '<html><head><title>404 Page not found</title></head><body><h1>Error: Page not found</h1></body></html>' }));
  return () => page.unroute(isApi);
}

const offline = (page: Page) => page.getByRole('button', { name: 'Offline. Try again', exact: true });
const openTab = (page: Page, name: string) => page.getByRole('navigation', { name: /^(Main|Mobile) navigation$/ }).getByRole('button', { name, exact: true }).click();

test('an unreachable server is said once on every tab, and the app comes back by itself', { tag: '@phone' }, async ({ page }) => {
  await signIn(page);
  await expect(page.locator('.next-workout-hero')).toBeVisible();
  const back = await serverGone(page);
  await page.reload();
  for (const tab of ['Overview', 'Workouts', 'Muscles', 'Exercises']) {
    await openTab(page, tab);
    await expect(offline(page)).toHaveCount(1);
    await expect(page.locator('main').getByRole('heading', { level: 1, name: tab === 'Muscles' ? 'Muscle coverage' : tab, exact: true })).toBeVisible();
    await expect(page.locator('main [aria-busy="true"], main .view-skeleton')).toHaveCount(0);
    await expect(page.locator('main .card-feedback, main [role="alert"]')).toHaveCount(0);
  }
  if (page.viewportSize()!.width < 640) expect((await offline(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await back();
  await expect(offline(page)).toHaveCount(0, { timeout: 25000 });
  await expect(page.locator('main .exercise-card, main .exercise-row').first()).toBeVisible();
});

test('a finished workout waiting for the server leaves the whole app open', { tag: '@phone' }, async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ workout, press }) => {
    const id = (await (await page.request.get('/api/workouts/active')).json()).id as string;
    const back = await serverGone(page);
    const sheet = page.getByRole('dialog', { name: workout, exact: true });
    await sheet.getByRole('spinbutton', { name: `${press} set 1 reps`, exact: true }).fill('6');
    await sheet.getByRole('button', { name: `Log ${press} set 1`, exact: true }).click();
    await sheet.getByRole('button', { name: 'Workout options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Finish workout', exact: true }).click();
    await page.getByRole('dialog', { name: 'Finish your workout?', exact: true }).getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(sheet).toContainText('Finished on this device. Waiting to sync.');
    await sheet.getByRole('button', { name: 'Close dialog', exact: true }).click();

    const waiting = page.getByRole('region', { name: 'Finished workout', exact: true });
    await expect(waiting).toContainText('Syncs when you’re back online.');
    // Quitting changes nothing: no workout to resume, no sheet in the way, every tab in reach.
    await page.reload();
    await expect(waiting).toContainText(workout);
    await expect(offline(page)).toHaveCount(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Resume/ })).toHaveCount(0);
    await openTab(page, 'Muscles');
    await expect(page.getByRole('heading', { level: 1, name: 'Muscle coverage', exact: true })).toBeVisible();
    await openTab(page, 'Overview');
    await waiting.getByRole('button', { name: 'View summary', exact: true }).click();
    await expect(sheet).toContainText('Completed workout');
    await sheet.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await openTab(page, 'Workouts');

    await back();
    await expect(offline(page)).toHaveCount(0, { timeout: 25000 });
    await expect.poll(async () => (await (await page.request.get(`/api/workouts/${id}`)).json()).active, { timeout: 25000 }).toBe(false);
    await openTab(page, 'Overview');
    await expect(waiting).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.request.delete(`/api/workouts/${id}`, { headers: { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin } });
  });
});

test('sets added, logged and finished in an outage all arrive in a few requests, whatever another device typed', { tag: '@phone' }, async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ workout, press }) => {
    const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
    const id = (await (await page.request.get('/api/workouts/active')).json()).id as string;
    const back = await serverGone(page);
    const sheet = page.getByRole('dialog', { name: workout, exact: true });
    for (const number of [2, 3, 4]) {
      await sheet.getByRole('button', { name: /^Add set/ }).click();
      await expect(sheet.getByRole('spinbutton', { name: `${press} set ${number} reps`, exact: true })).toBeVisible();
    }
    for (const number of [1, 2, 3, 4]) {
      await sheet.getByRole('spinbutton', { name: `${press} set ${number} reps`, exact: true }).fill('6');
      await sheet.getByRole('button', { name: `Log ${press} set ${number}`, exact: true }).click();
      await expect(sheet.getByRole('button', { name: `Unlog ${press} set ${number}`, exact: true })).toBeVisible();
    }
    await sheet.getByRole('button', { name: 'Workout options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Finish workout', exact: true }).click();
    await page.getByRole('dialog', { name: 'Finish your workout?', exact: true }).getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(sheet).toContainText('Finished on this device. Waiting to sync.');
    await page.goto('about:blank');

    // Meanwhile the workout, still open on the server, is looked at elsewhere.
    const open = await (await page.request.get(`/api/workouts/${id}`)).json();
    const typed = await page.request.patch(`/api/workouts/${id}/sets/${open.exercises[0].sets[0].id}`, { headers, data: { revision: open.revision, reps: 5 } });
    expect(typed.ok(), await typed.text()).toBeTruthy();
    await back();
    const writes: string[] = [];
    page.on('request', request => { if (request.method() !== 'GET' && request.url().includes(`/api/workouts/${id}`)) writes.push(request.method()); });
    await page.goto('/');
    await expect.poll(async () => (await (await page.request.get(`/api/workouts/${id}`)).json()).active, { timeout: 25000 }).toBe(false);
    const saved = await (await page.request.get(`/api/workouts/${id}`)).json();
    expect(saved.exercises[0].sets.map((set: { reps: number; done: boolean }) => [set.reps, set.done])).toEqual(Array(4).fill([6, true]));
    expect(writes.length).toBeLessThanOrEqual(4);
    await expect(page.getByRole('region', { name: 'Finished workout', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Resume/ })).toHaveCount(0);
    await page.request.delete(`/api/workouts/${id}`, { headers });
  });
});

test('a workout another device saved first is settled in one tap, and nothing is left asking', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ workout, press }) => {
    const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
    const id = (await (await page.request.get('/api/workouts/active')).json()).id as string;
    const back = await serverGone(page);
    const sheet = page.getByRole('dialog', { name: workout, exact: true });
    await sheet.getByRole('spinbutton', { name: `${press} set 1 reps`, exact: true }).fill('6');
    await sheet.getByRole('button', { name: `Log ${press} set 1`, exact: true }).click();
    await sheet.getByRole('button', { name: 'Workout options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Finish workout', exact: true }).click();
    await page.getByRole('dialog', { name: 'Finish your workout?', exact: true }).getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(sheet).toContainText('Finished on this device. Waiting to sync.');
    await page.goto('about:blank');

    // The same workout is logged with other reps and finished on another device.
    const open = await (await page.request.get(`/api/workouts/${id}`)).json();
    const logged = await page.request.patch(`/api/workouts/${id}/sets/${open.exercises[0].sets[0].id}`, { headers, data: { revision: open.revision, reps: 5, done: true } });
    expect(logged.ok(), await logged.text()).toBeTruthy();
    const finished = await page.request.post(`/api/workouts/${id}/finish`, { headers, data: { revision: (await logged.json()).revision, idempotencyId: crypto.randomUUID() } });
    expect(finished.ok(), await finished.text()).toBeTruthy();
    await back();
    await page.goto('/');

    const keep = page.getByRole('button', { name: 'Keep the saved workout', exact: true });
    await expect(sheet).toContainText('Already saved on another device', { timeout: 25000 });
    await keep.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^(Resume|Open workout)/ })).toHaveCount(0);
    await expect(page.locator('main .card-feedback, main [role="alert"], .shell-banner')).toHaveCount(0);
    await expect(page.getByText('Not saved', { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.next-workout-hero')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await (await page.request.get(`/api/workouts/${id}`)).json()).exercises[0].sets[0].reps).toBe(5);
    await page.request.delete(`/api/workouts/${id}`, { headers });
  });
});

test('a set logged while the hosting answers "not found" is kept and sent once the server is back', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ workout, press }, weightOnServer) => {
    const back = await serverGone(page);
    const sheet = page.getByRole('dialog', { name: workout, exact: true });
    const weight = sheet.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    await weight.fill('55');
    await weight.blur();
    await expect(sheet.locator('.workout-sync-status')).toHaveText('Offline');
    await sheet.getByRole('button', { name: 'Minimize workout', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Resume/ }).first()).toBeVisible();
    await page.reload();
    await expect(weight).toHaveValue('55');
    await back();
    await expect.poll(weightOnServer, { timeout: 30000 }).toBe(55);
    await expect(sheet.locator('.workout-sync-status')).toHaveCount(0);
  });
});
