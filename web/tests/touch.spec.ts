import { expect, test } from '@playwright/test';
import type { CDPSession, Locator, Page } from '@playwright/test';
import { saveGymAs } from './saveGymAs';
import { signIn } from './signIn';

// Real touch input through the Chrome DevTools protocol. Synthetic PointerEvents skip the browser's
// own gesture handling, so they cannot show whether touch-action and scrolling let a gesture
// through; these do.
async function drag(page: Page, cdp: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }, steps = 12, holdMs = 0) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let step = 1; step <= steps; step += 1) {
    const point = { x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
    await page.waitForTimeout(12);
  }
  if (holdMs) await page.waitForTimeout(holdMs);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function press(page: Page, cdp: CDPSession, at: { x: number; y: number }) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await page.waitForTimeout(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function centre(locator: Locator) {
  // Measure after entrance/spring transitions finish; normal-motion coordinates change
  // while a sheet settles. This preserves and exercises the real animation.
  await locator.evaluate(async element => {
    const dialog = element.closest('dialog');
    await Promise.all((dialog?.getAnimations() ?? []).map(animation => animation.finished.catch(() => undefined)));
  });
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test('overview weeks change by tap, and the calendar sheet jumps straight to a picked week', async ({ page }) => {
  const calendar = page.getByRole('region', { name: 'Training calendar' });
  const relativeWeek = calendar.locator('.calendar-range-relative');
  const reset = calendar.getByRole('button', { name: 'Return to this week' });
  await expect(relativeWeek).toContainText('This week');
  await expect(reset).toHaveCount(0);

  // The week arrows are touch targets on phones too: weeks no longer swipe.
  const previous = calendar.getByRole('button', { name: 'Previous week' });
  await expect(previous).toBeVisible();
  expect((await previous.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await previous.tap();
  await expect(relativeWeek).toContainText('Last week');
  await expect(reset).toBeVisible();
  await reset.tap();
  await expect(reset).toHaveCount(0);

  // A vertical gesture starting on a day still scrolls the Overview page.
  const cdp = await page.context().newCDPSession(page);
  const weekDays = calendar.getByRole('group', { name: 'Days of the week', exact: true });
  await weekDays.evaluate(element => element.scrollIntoView({ block: 'center' }));
  const before = (await weekDays.boundingBox())!;
  const start = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await drag(page, cdp, start, { x: start.x, y: start.y - 90 });
  await expect.poll(async () => (await weekDays.boundingBox())!.y).toBeLessThan(before.y - 15);

  // The range opens the month calendar; a day two weeks from today shows its week. (Earlier months
  // open only when the account has workouts there, which this fresh account does not.)
  await calendar.getByRole('button', { name: /Open calendar$/ }).tap();
  const sheet = page.getByRole('dialog', { name: 'Training calendar', exact: true });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Previous month', exact: true })).toBeVisible();
  // The title bar holds the month and its arrows; no lone year chip. Today returns from another
  // month, and every title-bar control is a phone-size target.
  await expect(sheet.locator('.calendar-year-chip')).toHaveCount(0);
  const backToToday = sheet.getByRole('button', { name: 'Go to this month', exact: true });
  await expect(backToToday).toHaveCount(0);
  for (const control of await sheet.locator('.calendar-sheet-toolbar .button').all()) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  // It can sit where the calendar was opened from, where a press this soon only repeats that one (lib/openingPress.ts).
  await page.waitForTimeout(500);
  await sheet.getByRole('button', { name: /Choose another month$/ }).tap();
  await expect(sheet.getByRole('group', { name: /^Months of / })).toBeVisible();
  await sheet.getByRole('button', { name: /Back to / }).tap();
  await expect(sheet.getByRole('grid')).toBeVisible();
  const days = sheet.getByRole('grid').getByRole('button', { name: /\. Show this week$/ });
  const current = await days.evaluateAll(cells => cells.map(cell => cell.getAttribute('aria-current')));
  const today = current.indexOf('date');
  expect(today).toBeGreaterThanOrEqual(0);
  await days.nth(today >= 14 ? today - 14 : today + 14).tap();
  await expect(sheet).toBeHidden();
  await expect(relativeWeek).not.toContainText('This week');
  await expect(reset).toBeVisible();
});

test('a button answers its first press right after a scroll or a dragged-away sheet, and only once', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  const tab = (name: string) => page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name, exact: true });
  await page.evaluate(() => {
    const clicks = { count: 0 };
    Object.assign(window, { clicks });
    window.addEventListener('click', () => { clicks.count += 1; });
  });
  const clicks = () => page.evaluate(() => (window as unknown as { clicks: { count: number } }).clicks.count);
  // The thumb is on the dock while the page it flicked is still gliding.
  const exercises = await centre(tab('Exercises'));
  const workouts = await centre(tab('Workouts'));
  await drag(page, cdp, { x: 200, y: 640 }, { x: 200, y: 380 }, 6);
  await press(page, cdp, exercises);
  await expect(page.getByRole('heading', { name: 'Exercises', level: 1 })).toBeVisible();
  await page.waitForTimeout(800);
  expect(await clicks()).toBe(1);

  await press(page, cdp, workouts);
  await page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: 'New workout', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Build a workout' });
  const header = await centre(editor.locator('header').first());
  const before = await clicks();
  await drag(page, cdp, { x: header.x - 60, y: header.y }, { x: header.x - 60, y: header.y + 320 });
  await expect(editor).toBeHidden();
  await press(page, cdp, exercises);
  await expect(page.getByRole('heading', { name: 'Exercises', level: 1 })).toBeVisible();
  await page.waitForTimeout(800);
  expect(await clicks()).toBe(before + 1);
});

test('pressing Start twice opens the preview instead of opening and cancelling it', async ({ page }) => {
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const active = await (await page.request.get('/api/workouts/active')).json();
  if (active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers });
  // Enough exercises for a full-height preview, whose Cancel then sits where Start was pressed.
  const exercises = (await (await page.request.get('/api/exercises')).json()).slice(0, 5) as { id: string; name: string }[];
  const created = await page.request.post('/api/templates', { headers, data: { name: `Pressed twice ${Date.now()}`, focus: '', note: '',
    exercises: exercises.map(exercise => ({ exerciseId: exercise.id, sourceName: exercise.name, sets: [{ repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90 }] })) } });
  expect(created.ok(), await created.text()).toBeTruthy();
  try {
    await page.goto('/');
    const start = page.getByRole('button', { name: 'Start next workout', exact: true }).filter({ visible: true });
    await expect(start).toBeEnabled();
    const cdp = await page.context().newCDPSession(page);
    const at = await centre(start);
    await press(page, cdp, at);
    const preview = page.locator('dialog.day-detail-modal');
    await expect(preview).toBeVisible();
    await press(page, cdp, at);
    await page.waitForTimeout(700);
    await expect(preview).toBeVisible();
    // The same spot is Cancel, which works as ever once the preview has been up a moment.
    await press(page, cdp, at);
    await expect(preview).toBeHidden();
  } finally {
    await page.request.delete(`/api/templates/${(await created.json()).id}`, { headers });
  }
});

test('a bottom sheet closes when its header is dragged down', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await page.getByRole('button', { name: 'Workouts', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: 'New workout', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Build a workout' });
  await expect(editor).toBeVisible();

  // A short drag springs back; a long one dismisses, like the close button.
  const header = editor.locator('header').first();
  const start = await centre(header);
  await drag(page, cdp, { x: start.x - 60, y: start.y }, { x: start.x - 60, y: start.y + 40 });
  await expect(editor).toBeVisible();
  const settled = await centre(header);
  await drag(page, cdp, { x: settled.x - 60, y: settled.y }, { x: settled.x - 60, y: settled.y + 320 });
  await expect(editor).toBeHidden();
});

test('an option list opens as a bottom sheet on a phone and Back closes it', async ({ page }) => {
  await page.getByRole('button', { name: 'Muscles', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Muscle coverage period', exact: true }).click();
  const list = page.getByRole('listbox', { name: 'Muscle coverage period', exact: true });
  await expect(list).toBeVisible();
  await expect(list).toHaveClass(/picker-sheet/);
  const box = (await list.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(viewport.height - 2);
  expect(Math.round(box.width)).toBe(viewport.width);

  await page.goBack();
  await expect(list).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Muscle coverage', exact: true })).toBeVisible();
});

test('an option list is dragged away by its handle and leaves the dialog under it open', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await page.getByRole('button', { name: 'Exercises', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Create exercise', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Create custom exercise', exact: true });
  await form.getByRole('button', { name: 'Equipment', exact: true }).click();
  const list = page.getByRole('listbox', { name: 'Equipment', exact: true });
  await expect(list).toBeVisible();
  const handle = await centre(list.locator('.picker-sheet-head'));
  await drag(page, cdp, handle, { x: handle.x, y: handle.y + 320 });
  await expect(list).toBeHidden();
  await expect(form).toBeVisible();
});

test('the on-screen keyboard hides the bottom navigation instead of sitting on it', async ({ page }) => {
  await page.getByRole('button', { name: 'Exercises', exact: true }).filter({ visible: true }).first().click();
  const search = page.getByRole('textbox', { name: 'Search exercises' });
  await search.focus();
  const viewport = page.viewportSize()!;
  // An on-screen keyboard shrinks the visual viewport by roughly half of a phone's height.
  await page.setViewportSize({ width: viewport.width, height: Math.round(viewport.height * 0.55) });
  await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
  await expect(page.locator('.bottom-nav')).toBeHidden();
  await expect(search).toBeInViewport();

  await search.blur();
  await page.setViewportSize(viewport);
  await expect(page.locator('html')).not.toHaveAttribute('data-keyboard', 'open');
  await expect(page.locator('.bottom-nav')).toBeVisible();
});

test('a brief message follows a push up and away, and settles back after a slip sideways', async ({ page, context }) => {
  await signIn(page);
  await page.goto('/settings/gyms');
  const cdp = await context.newCDPSession(page);
  const toast = page.locator('.toast');
  await saveGymAs(page, 'Corner gym');
  await expect(toast).toHaveText('Corner gym saved.');
  const at = await toast.evaluate(async element => {
    await Promise.all(element.getAnimations().map(animation => animation.finished));
    const box = element.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await drag(page, cdp, at, { x: at.x + 70, y: at.y }, 4);
  await expect(toast).toBeVisible();
  await drag(page, cdp, at, { x: at.x, y: at.y - 40 }, 4);
  await expect(toast).toHaveCount(0, { timeout: 1500 });
});
