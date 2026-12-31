// Side branch only: measures the panel's fill at many sizes. Never goes to master.
import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { withOpenWorkout } from './openWorkout';

test.use({ reducedMotion: 'no-preference' });
const sizesFor = (project: string) => project === 'mobile'
  ? [[320, 568], [390, 844], [430, 932], [639, 900]]
  : [[640, 900], [1024, 768], [1440, 1000], [1440, 420]];

const offBy = (panel: Locator, row: Locator) => row.evaluate((rowElement, panelSelector) => {
  const panelElement = rowElement.closest(panelSelector)!;
  const fill = panelElement.querySelector('.floating-panel-highlight')!;
  const [a, b] = [fill.getBoundingClientRect(), rowElement.getBoundingClientRect()];
  const scroller = panelElement.querySelector('.floating-panel-scroll')!;
  const round = (value: number) => Math.round(value * 10) / 10;
  return { x: round(a.x - b.x), y: round(a.y - b.y), w: round(a.width - b.width), h: round(a.height - b.height),
    shown: fill.hasAttribute('data-shown'), scrolled: Math.round(scroller.scrollTop), scrolls: scroller.scrollHeight > scroller.clientHeight };
}, '.floating-panel');
const exact = (off: { x: number; y: number; w: number; h: number; shown: boolean }) =>
  off.shown && [off.x, off.y, off.w, off.h].every(side => Math.abs(side) < 1);

const report = (what: string, value: unknown) => console.log(`HIGHLIGHT ${what} ${JSON.stringify(value)}`);

/** How many bright (dark theme) or dark (light theme) pixels the row's words have, halfway through the opening. */
async function wordsHalfway(page: Page, row: Locator) {
  const paused = await page.evaluate(() => {
    const running = document.getAnimations().filter(animation => animation.playState !== 'finished');
    for (const animation of running) { animation.pause(); animation.currentTime = 200; }
    return running.length;
  });
  const { data, info } = await sharp(await row.locator('.custom-select-label').screenshot({ animations: 'allow' })).greyscale().raw().toBuffer({ resolveWithObject: true });
  let [low, high] = [255, 0];
  for (let index = 0; index < data.length; index += info.channels) { low = Math.min(low, data[index]); high = Math.max(high, data[index]); }
  await page.evaluate(() => document.getAnimations().forEach(animation => animation.play()));
  return { paused, contrast: high - low };
}

test('set type list at every size', { tag: '@phone' }, async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    const chip = page.getByRole('button', { name: `Set type for ${press} set 1: ` });
    const list = page.getByRole('listbox', { name: `Set type for ${press} set 1: ` });
    const row = (name: string) => list.getByRole('option', { name, exact: true });
    const wrong: string[] = [];
    const measure = async (what: string, name: string) => {
      await page.waitForTimeout(450);
      const off = await offBy(list, row(name));
      report(what, off);
      if (!exact(off)) wrong.push(what);
    };
    for (const chosen of ['Tempo set']) {
      await chip.click();
      await row(chosen).click();
      await expect(list).toHaveCount(0);
      for (const [width, height] of sizesFor(info.project.name)) {
        await page.setViewportSize({ width, height });
        for (const reducedMotion of ['no-preference', 'reduce'] as const) {
          await page.emulateMedia({ reducedMotion });
          const at = `${chosen} ${width}x${height} ${reducedMotion}`;
          await chip.click();
          if (reducedMotion === 'no-preference') {
            const words = await wordsHalfway(page, row(chosen));
            report(`${at} words halfway`, words);
            if (words.contrast < 100) wrong.push(`${at} words halfway`);
          }
          await measure(`${at} opened`, chosen);
          await page.keyboard.press('Escape');
          await expect(list).toHaveCount(0);
          await page.keyboard.press('ArrowDown');
          await measure(`${at} opened again by key`, chosen);
          await page.keyboard.press('End');
          await measure(`${at} End`, 'Tempo set');
          await page.keyboard.press('Home');
          await measure(`${at} Home`, 'Normal set');
          await page.keyboard.press('Escape');
          await expect(list).toHaveCount(0);
        }
      }
    }
    report('set type list, wrong', wrong);
    expect(wrong).toEqual([]);
  });
});

test('menus and lists without sections at every size', { tag: '@phone' }, async ({ page }, info) => {
  const wrong: string[] = [];
  const check = async (what: string, panel: Locator, row: Locator) => {
    await page.waitForTimeout(450);
    const off = await offBy(panel, row);
    report(what, off);
    if (!exact(off)) wrong.push(what);
  };
  for (const [width, height] of sizesFor(info.project.name).slice(0, 3)) {
    await page.setViewportSize({ width, height });
    await page.goto('/workouts');
    await page.getByRole('button', { name: 'New', exact: true }).click();
    const menu = page.getByRole('menu', { name: 'Add a workout or program' });
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await check(`menu ${width}x${height}`, menu, menu.getByRole('menuitem').nth(1));

    await page.goto('/exercises');
    await page.getByRole('button', { name: 'Create exercise', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Create custom exercise', exact: true });
    await form.getByText('More options', { exact: true }).click();
    await form.getByRole('button', { name: 'Secondary muscles', exact: true }).click();
    const several = page.getByRole('listbox', { name: 'Secondary muscles', exact: true });
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await check(`several ${width}x${height}`, several, several.getByRole('option', { selected: true }));
    await page.keyboard.press('Escape');
    await expect(several).toHaveCount(0);
    await form.getByRole('button', { name: 'Secondary muscles', exact: true }).click();
    await check(`several ${width}x${height} opened again`, several, several.getByRole('option', { selected: true }));
  }
  report('menus and plain lists, wrong', wrong);
  expect(wrong).toEqual([]);
});
