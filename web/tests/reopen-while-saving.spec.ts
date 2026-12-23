import { expect, test } from '@playwright/test';
import { slowDeviceStorage, withOpenWorkout } from './openWorkout';

test.use({ actionTimeout: 10000 });

test('a workout closed and opened again while an edit is saving still shows that edit', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ workout, press }, weightOnServer) => {
    await slowDeviceStorage(page, 2000);
    await page.reload();
    const weight = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    await expect(weight).toHaveValue('70');
    await expect(page.locator('.recovery-shell')).toHaveCount(0, { timeout: 20000 });
    await weight.fill('55');
    await weight.blur();
    await page.getByRole('dialog', { name: workout, exact: true }).getByRole('button', { name: 'Minimize workout', exact: true }).click();
    await expect(weight).toHaveCount(0);
    await page.getByRole('button', { name: /^Resume/ }).first().click();
    await expect(weight).toHaveValue('55');
    await expect.poll(weightOnServer, { timeout: 30000 }).toBe(55);
    await expect(weight).toHaveValue('55');

    // The next edit sends the whole set, so an old weight still on screen would go back with it.
    const reps = page.getByRole('spinbutton', { name: `${press} set 1 reps`, exact: true });
    await reps.fill('6');
    await reps.blur();
    await page.waitForTimeout(3000);
    expect(await weightOnServer()).toBe(55);
  });
});

test('reloading while a workout edit is being sent asks nothing and keeps the edit', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }, weightOnServer) => {
    const asked: string[] = [];
    page.on('dialog', dialog => { asked.push(dialog.type()); void dialog.accept(); });
    let letGo!: () => void;
    const held = new Promise<void>(resolve => { letGo = resolve; });
    await page.route('**/api/workouts/**', async route => {
      if (route.request().method() !== 'GET') await held;
      await route.continue().catch(() => undefined);
    });
    const weight = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    const sent = page.waitForRequest(request => request.url().includes('/api/workouts/') && request.method() !== 'GET');
    await weight.fill('55');
    await weight.blur();
    await sent;
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    letGo();
    expect(asked).toEqual([]);
    await expect(weight).toHaveValue('55');
    await expect.poll(weightOnServer, { timeout: 30000 }).toBe(55);
  });
});

test('leaving asks first only while an edit is not on this device yet', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }, weightOnServer) => {
    await slowDeviceStorage(page, 2000);
    await page.reload();
    const weight = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    await expect(weight).toHaveValue('70');
    await expect(page.locator('.recovery-shell')).toHaveCount(0, { timeout: 20000 });
    const asked: string[] = [];
    page.on('dialog', dialog => { asked.push(dialog.type()); void dialog.dismiss(); });

    await weight.fill('55');
    const synced = page.waitForResponse(response => response.url().includes('/sets/') && response.request().method() === 'PATCH', { timeout: 30000 });
    await weight.blur();
    const stayed = page.reload().catch(() => undefined);
    await expect.poll(() => asked).toEqual(['beforeunload']);
    await expect(weight).toHaveValue('55');

    // Once the server has the edit, the app still notes that on the device. Leaving then loses nothing.
    await synced;
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    await stayed;
    expect(asked).toEqual(['beforeunload']);
    await expect(weight).toHaveValue('55');
    await expect.poll(weightOnServer, { timeout: 30000 }).toBe(55);
  });
});
