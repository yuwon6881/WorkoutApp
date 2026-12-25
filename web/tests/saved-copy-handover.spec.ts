import { expect, test, type Page } from '@playwright/test';
import { slowDeviceStorage, withOpenWorkout } from './openWorkout';

test.use({ actionTimeout: 10000 });

/// Reopens a workout the way a slow connection does: the copy on this device is on screen and can be
/// typed in, and `answer` lets the server's reply through. The rest of the app opens around it, or,
/// on a device that lost its launch summary, the workout stands on its own until then.
async function reopenWithSlowServer(page: Page, alone: boolean) {
  let answer!: () => void;
  const answered = new Promise<void>(resolve => { answer = resolve; });
  await page.route('**/api/bootstrap/launch', async route => { await answered; await route.continue().catch(() => undefined); });
  if (alone) await page.addInitScript(() => localStorage.removeItem('workout-launch-snapshot-open'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator(alone ? '.recovery-shell' : '.app-shell:not(.recovery-shell)')).toHaveCount(1);
  return async () => {
    const reply = page.waitForResponse('**/api/bootstrap/launch');
    answer();
    await (await reply).finished();
  };
}

for (const alone of [false, true]) {
const where = alone ? ' on a device without a launch summary' : '';

test(`a weight being entered when the server answers is kept${where}`, { tag: '@phone' }, async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }, weightOnServer) => {
    const answer = await reopenWithSlowServer(page, alone);
    const weight = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    const keypad = page.getByRole('dialog', { name: 'Weight', exact: true });
    await weight.click();
    const touch = info.project.name === 'mobile';
    if (touch) for (const digit of ['5', '5']) await keypad.getByRole('button', { name: digit, exact: true }).click();
    else {
      // A click selects the old weight one frame later. Typing before that would land between its digits.
      await expect.poll(() => weight.evaluate((field: HTMLInputElement) => field.value.slice(field.selectionStart!, field.selectionEnd!))).toBe('70');
      await weight.pressSequentially('55');
    }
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

test(`a weight entered while the answer is being taken in is kept${where}`, async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }, weightOnServer) => {
    await slowDeviceStorage(page, 2000);
    const answer = await reopenWithSlowServer(page, alone);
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
}
