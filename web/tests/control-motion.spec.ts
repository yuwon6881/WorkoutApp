import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { withOpenWorkout } from './openWorkout';

// How the shared controls move. Everything else in the suite runs with motion reduced.
test.use({ reducedMotion: 'no-preference' });

const scaleOf = (control: Locator) => control.evaluate(element => getComputedStyle(element).scale);
const centre = async (control: Locator) => {
  const box = (await control.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
};

async function openExercises(page: Page) {
  await page.goto('/exercises');
  await expect(page.getByRole('heading', { name: 'Exercises', exact: true })).toBeVisible();
  // The press motion loads once the page is up.
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(entry => entry.name.includes('pressMotion')));
  await page.waitForTimeout(400);
}

test('a button sinks under a press, springs back, and is still pressed at its very edge', async ({ page }) => {
  await openExercises(page);
  const create = page.getByRole('button', { name: 'Create exercise' });
  const { x, y, box } = await centre(create);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect.poll(() => scaleOf(create)).toMatch(/^0\.9/);
  await page.mouse.move(x, box.y + box.height + 60);
  await page.mouse.up();
  await expect.poll(() => scaleOf(create)).toBe('none');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Shrinking here would move the edge out from under the pointer and lose the click.
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.waitForTimeout(150);
  expect(await scaleOf(create)).toBe('none');
  await page.mouse.up();
  await expect(page.getByRole('dialog', { name: 'Create custom exercise' })).toBeVisible();
});

test('nothing sinks for someone who asked for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openExercises(page);
  const create = page.getByRole('button', { name: 'Create exercise' });
  const { x, y } = await centre(create);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(150);
  expect(await scaleOf(create)).toBe('none');
  await page.mouse.up();
});

/// The panel's one fill lies exactly over a row.
const fillCovers = (list: Locator, row: Locator) => expect.poll(async () => {
  const [over, under] = [await list.locator('.floating-panel-highlight').boundingBox(), await row.boundingBox()];
  return (['x', 'y', 'width', 'height'] as const).every(side => Math.abs(over![side] - under![side]) < 1);
}).toBe(true);

test('one fill follows the pointed-at row of a dropdown and lands on it exactly', async ({ page }) => {
  await openExercises(page);
  await page.getByRole('button', { name: 'Filter exercise category' }).click();
  const list = page.getByRole('listbox', { name: 'Filter exercise category' });
  await expect(list).toBeVisible();

  await fillCovers(list, list.getByRole('option', { selected: true }));
  await list.getByRole('option').nth(3).hover();
  await fillCovers(list, list.getByRole('option').nth(3));
  await page.keyboard.press('ArrowUp');
  await fillCovers(list, list.getByRole('option').nth(2));
});

test('the fill opens on the chosen row of a list in sections, which slide in as it opens', { tag: '@phone' }, async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    const chip = page.getByRole('button', { name: `Set type for ${press} set 1: ` });
    const list = page.getByRole('listbox', { name: `Set type for ${press} set 1: ` });
    const row = (name: string) => list.getByRole('option', { name, exact: true });
    await chip.click();
    await fillCovers(list, row('Normal set'));
    await row('Tempo set').click();
    await expect(list).toHaveCount(0);

    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion });
      await chip.click();
      await expect(row('Tempo set')).toHaveAttribute('aria-selected', 'true');
      await fillCovers(list, row('Tempo set'));
      await page.keyboard.press('ArrowUp');
      await fillCovers(list, row('Pause set'));
      await page.keyboard.press('Escape');
      await expect(list).toHaveCount(0);
    }
  });
});

test('a menu opened with the pointer offers no row until one is pointed at or reached by key', async ({ page }) => {
  await page.goto('/workouts');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Add a workout or program' });
  const fill = menu.locator('.floating-panel-highlight');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await expect(fill).not.toHaveAttribute('data-shown');
  await page.keyboard.press('ArrowDown');
  await expect(fill).toHaveAttribute('data-shown');
});

const muscleChip = (page: Page, index: number) =>
  page.getByRole('group', { name: 'Filter exercises by muscle' }).getByRole('button').nth(index);

const markerCovers = (page: Page, chip: Locator) => expect.poll(async () => {
  const [marker, chosen] = [await page.locator('.chip-marker').boundingBox(), await chip.boundingBox()];
  return Math.abs(marker!.x - chosen!.x) < 1 && Math.abs(marker!.width - chosen!.width) < 1;
}).toBe(true);

test('the muscle filter\'s fill settles on the chosen chip', async ({ page }) => {
  await openExercises(page);
  await muscleChip(page, 2).click();
  await markerCovers(page, muscleChip(page, 2));
});

test('a chosen chip has its final width at once, so its fill is measured right', async ({ page }) => {
  await openExercises(page);
  // Chosen without a pointer, so nothing but the choice itself can change the chip's box.
  const [atOnce, settled] = await muscleChip(page, 2).evaluate(async chip => {
    const width = () => chip.getBoundingClientRect().width;
    (chip as HTMLElement).click();
    while (!chip.classList.contains('active')) await new Promise(requestAnimationFrame);
    const first = width();
    await new Promise(resolve => setTimeout(resolve, 400));
    return [first, width()];
  });
  expect(atOnce).toBeCloseTo(settled, 3);
});

test('the fill stays on its chip when a chip before it, or its own, grows', async ({ page }) => {
  await openExercises(page);
  await muscleChip(page, 2).click();
  await markerCovers(page, muscleChip(page, 2));
  for (const index of [1, 2]) {
    await muscleChip(page, index).evaluate(chip => { chip.style.paddingInline = '30px'; });
    await markerCovers(page, muscleChip(page, 2));
  }
});
