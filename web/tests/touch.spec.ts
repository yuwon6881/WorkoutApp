import { expect, test } from '@playwright/test';
import type { CDPSession, Locator, Page } from '@playwright/test';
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

test('overview touch gestures settle on exactly one whole week', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const calendar = page.getByRole('region', { name: 'Training calendar' });
  const rail = calendar.locator('.calendar-week-rail');
  await expect(rail).toBeVisible();
  await expect(calendar.getByRole('button', { name: 'Previous week' })).toBeHidden();
  await expect(calendar.getByRole('button', { name: 'Next week' })).toBeHidden();
  // Return to this week appears only once the rail has left the current week.
  const reset = calendar.getByRole('button', { name: 'Return to this week' });
  await expect(reset).toHaveCount(0);

  // Position rail in the vertical center of the viewport so the gesture is well clear of the fixed mobile bottom dock.
  await rail.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));

  const cdp = await page.context().newCDPSession(page);
  const box = (await rail.boundingBox())!;
  const from = { x: box.x + box.width - 20, y: box.y + box.height / 2 };
  const to = { x: box.x + 20, y: box.y + box.height / 2 };

  // Assert native touch hit targets are genuinely within the calendar rail at both endpoints before dispatching.
  const hitCheck = await rail.evaluate((el, { from, to }) => {
    const startEl = document.elementFromPoint(from.x, from.y);
    const endEl = document.elementFromPoint(to.x, to.y);
    return {
      startWithinRail: Boolean(startEl && el.contains(startEl)),
      endWithinRail: Boolean(endEl && el.contains(endEl)),
      startTag: startEl ? `${startEl.tagName.toLowerCase()}${startEl.className ? '.' + startEl.className.replace(/\s+/g, '.') : ''}` : null,
      endTag: endEl ? `${endEl.tagName.toLowerCase()}${endEl.className ? '.' + endEl.className.replace(/\s+/g, '.') : ''}` : null,
    };
  }, { from, to });

  expect(hitCheck.startWithinRail).toBe(true);
  expect(hitCheck.endWithinRail).toBe(true);

  testInfo.attach('touch-geometry', {
    body: JSON.stringify({
      viewport: page.viewportSize(),
      railBox: box,
      hitCheck,
    }, null, 2),
    contentType: 'application/json',
  });

  const relativeWeek = calendar.locator('.calendar-range-relative');
  const currentWeek = calendar.getByRole('group', { name: 'Days of the week', exact: true });
  const expectFullWeek = async () => {
    await expect(currentWeek.getByRole('button')).toHaveCount(7);
    await expect.poll(() => rail.evaluate(el => Math.abs(el.scrollLeft - el.clientWidth))).toBeLessThanOrEqual(1);
  };

  // A small exploratory drag eases back to the same dates, even if held before release.
  await drag(page, cdp, from, { x: from.x - 55, y: from.y }, 15, 180);
  await expectFullWeek();
  await expect(relativeWeek).toContainText('This week');
  await expect(reset).toHaveCount(0);

  await drag(page, cdp, from, to, 20);
  await expect(relativeWeek).toContainText('Next week');
  await expect(reset).toBeVisible();
  await expectFullWeek();

  await drag(page, cdp, to, from, 8);
  await expect(relativeWeek).toContainText('This week');
  await expectFullWeek();
  await drag(page, cdp, to, from, 8);
  await expect(relativeWeek).toContainText('Last week');
  await expectFullWeek();

  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: viewport.width - 40, height: viewport.height - 80 });
  await expectFullWeek();
  await expect(relativeWeek).toContainText('Last week');

  await reset.click();
  await expect(reset).toHaveCount(0);
  await expectFullWeek();
  await expect(currentWeek).toBeInViewport();

  // A vertical gesture starting on a day still scrolls the Overview page.
  const beforeScroll = (await rail.boundingBox())!;
  const verticalStart = { x: beforeScroll.x + beforeScroll.width / 2, y: beforeScroll.y + beforeScroll.height / 2 };
  await drag(page, cdp, verticalStart, { x: verticalStart.x, y: verticalStart.y - 90 });
  await expect.poll(async () => (await rail.boundingBox())!.y).toBeLessThan(beforeScroll.y - 15);
  await expect(relativeWeek).toContainText('This week');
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
