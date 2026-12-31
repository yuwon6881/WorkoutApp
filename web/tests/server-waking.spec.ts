import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';

const status = (page: Page) => page.locator('.topbar').getByRole('status');
const openTab = (page: Page, name: string) => page.getByRole('navigation', { name: /^(Main|Mobile) navigation$/ }).getByRole('button', { name, exact: true }).click();

/** Holds the launch read, as a server that has gone to sleep does, until it is let through or fails. */
async function sleepingServer(page: Page) {
  let settle!: (answers: boolean) => void;
  const woken = new Promise<boolean>(resolve => { settle = resolve; });
  await page.route('**/api/bootstrap/launch', async route => { await (await woken ? route.continue() : route.abort()); });
  return { answer: () => settle(true), fail: () => settle(false) };
}

/** A device that has read Overview and Muscles before, opened again. */
async function reopenOnSavedCopy(page: Page) {
  await signIn(page);
  await openTab(page, 'Muscles');
  await expect(page.locator('.muscle-balance-map-panel')).toBeVisible();
  await openTab(page, 'Overview');
  await expect(page.locator('.training-calendar-card')).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('workout-launch-snapshot'))).not.toBeNull();
  const server = await sleepingServer(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.next-workout-hero')).toBeVisible();
  return server;
}

test('a saved copy says it is updating until the sleeping server answers', { tag: '@phone' }, async ({ page }) => {
  const server = await reopenOnSavedCopy(page);
  try {
    await expect(status(page)).toHaveText('Updating');
    const lines = page.locator('main .updating-line');
    await expect(page.locator('.next-workout-hero > .updating-line')).toHaveCount(1);
    await expect(page.locator('.training-calendar-card > .updating-line')).toHaveCount(1);
    const waitingAt = await page.locator('.training-calendar-card').boundingBox();

    // Every page is that same saved copy, so each says so.
    await openTab(page, 'Muscles');
    await expect(status(page)).toHaveText('Updating');
    await expect(page.locator('.muscle-balance-map-panel > .updating-line')).toHaveCount(1);
    await openTab(page, 'Overview');

    server.answer();
    await expect(status(page)).toHaveText('');
    await expect(lines).toHaveCount(0);
    expect(await page.locator('.training-calendar-card').boundingBox()).toEqual(waitingAt);
  } finally { server.answer(); }
});

test('a server that gives no answer is offline, no longer updating', async ({ page }) => {
  const server = await reopenOnSavedCopy(page);
  try {
    await expect(status(page)).toHaveText('Updating');
    server.fail();
    await expect(page.getByRole('button', { name: 'Offline. Try again', exact: true })).toBeVisible();
    await expect(status(page)).toHaveText('Offline');
    await expect(page.locator('.updating-line')).toHaveCount(0);
  } finally { server.fail(); }
});
