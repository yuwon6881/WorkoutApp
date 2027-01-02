import { expect, test, type Locator, type Page } from '@playwright/test';
import { withOpenWorkout } from './openWorkout';

/// One hand, a small phone, large text and a phone on its side, in an open workout.
test.use({ serviceWorkers: 'block' });

const box = async (part: Locator) => (await part.boundingBox())!;
const inside = (part: { x: number; y: number; width: number; height: number }, width: number, height: number) =>
  part.x >= -0.5 && part.y >= -0.5 && part.x + part.width <= width + 0.5 && part.y + part.height <= height + 0.5;

/// Android's text size setting enlarges every font and no width, which a desktop browser cannot do, so
/// the page's fonts are enlarged by hand once the stylesheets have been told how much.
async function enlargeText(page: Page, root: string, scale: number) {
  await page.evaluate(([selector, by]) => {
    document.documentElement.style.setProperty('--text-scale', String(by));
    const parts = [...document.querySelectorAll<HTMLElement>(`${selector}, ${selector} *`)];
    const sizes = parts.map(part => Number.parseFloat(getComputedStyle(part).fontSize));
    parts.forEach((part, index) => part.style.setProperty('font-size', `${sizes[index] * (by as number)}px`, 'important'));
  }, [root, scale] as const);
}

/** Whether a field or a line of text is wide enough for what it says. */
const cutOff = (part: Locator) => part.evaluate(element => {
  if (element instanceof HTMLInputElement) {
    const style = getComputedStyle(element);
    const pen = document.createElement('canvas').getContext('2d')!;
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const wide = pen.measureText(element.value).width + element.value.length * (Number.parseFloat(style.letterSpacing) || 0);
    return wide - (element.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)) > 0.5;
  }
  return element.scrollWidth - element.clientWidth > 1;
});

test('a changed set is one visit: a weight step, Next, one rep fewer, and its effort', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    const weight = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    const reps = page.getByRole('spinbutton', { name: `${press} set 1 reps`, exact: true });
    await weight.tap();
    const load = page.getByRole('dialog', { name: 'Weight', exact: true });
    await load.getByRole('button', { name: 'Heavier: 72.5 kg', exact: true }).tap();
    await load.getByRole('button', { name: 'Next: reps', exact: true }).tap();
    await expect(load).toHaveCount(0);
    await expect(weight).toHaveValue('72.5');

    const entry = page.getByRole('dialog', { name: 'Reps & RIR', exact: true });
    await entry.getByRole('button', { name: '8', exact: true }).tap();
    await entry.getByRole('button', { name: 'One rep fewer', exact: true }).tap();
    await expect(entry.locator('.reps-entry-value')).toContainText('7');
    // A digit after a step starts the count over, as it does after opening the sheet.
    const chips = entry.locator('.rir-chip');
    const places = await chips.evaluateAll(all => all.map(chip => chip.getBoundingClientRect()).map(({ left, right }) => ({ left, right })));
    for (let i = 1; i < places.length; i++) expect(places[i].left - places[i - 1].right).toBeGreaterThanOrEqual(7.9);
    await chips.nth(2).tap();
    await expect(entry).toHaveCount(0);
    await expect(reps).toHaveValue('7');

    // Back from the second sheet leaves the workout open and the set as it was.
    await weight.tap();
    await load.getByRole('button', { name: 'Next: reps', exact: true }).tap();
    await entry.getByRole('button', { name: 'One rep more', exact: true }).tap();
    await page.goBack();
    await expect(entry).toHaveCount(0);
    await expect(load).toHaveCount(0);
    await expect(reps).toHaveValue('7');

    const tick = await box(page.getByRole('button', { name: `Log ${press} set 1`, exact: true }));
    const field = await box(reps);
    expect(tick.x - (field.x + field.width), 'room between the reps and the tick').toBeGreaterThanOrEqual(7.9);
  });
});

test('both keypads fit a short phone without scrolling, also with large text', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    for (const [field, name] of [['weight', 'Weight'], ['reps', 'Reps & RIR']] as const) {
      await page.getByRole('spinbutton', { name: `${press} set 1 ${field}`, exact: true }).tap();
      const sheet = page.getByRole('dialog', { name, exact: true });
      for (const scale of [1, 1.3]) {
        if (scale > 1) await enlargeText(page, 'dialog.reps-rir-modal', scale);
        expect(await sheet.locator('.modal-body').evaluate(body => body.scrollHeight - body.clientHeight), `${name} at ${scale}`).toBeLessThanOrEqual(1);
        const done = await box(sheet.getByRole('button', { name: 'Done', exact: true }));
        expect(done.y + done.height, `Done on the ${name} keypad at ${scale}`).toBeLessThanOrEqual(640);
      }
      await page.evaluate(() => document.documentElement.style.removeProperty('--text-scale'));
      await sheet.getByRole('button', { name: 'Close dialog' }).tap();
    }
  });
});

test('no figure is cut off on a narrow phone with large text', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    const weight = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    const keypad = page.getByRole('dialog', { name: 'Weight', exact: true });
    await weight.tap();
    for (const key of ['1', '0', '2', 'Decimal point', '5']) await keypad.getByRole('button', { name: key, exact: true }).tap();
    await keypad.getByRole('button', { name: 'Done', exact: true }).tap();
    await expect(weight).toHaveValue('102.5');
    expect(await cutOff(weight)).toBe(false);
    await enlargeText(page, '.workout-set-table-container', 1.3);
    expect(await cutOff(weight), 'the weight at large text').toBe(false);
    const badge = await box(page.locator('.reps-rir-badge').first());
    const reps = await box(page.getByRole('spinbutton', { name: `${press} set 1 reps`, exact: true }));
    expect(badge.width, 'the effort stays in the room kept for it').toBeLessThanOrEqual(28);
    expect(badge.y).toBeGreaterThanOrEqual(reps.y);

    await page.getByRole('button', { name: `Edit rest timer for ${press}`, exact: true }).tap();
    const rest = page.getByRole('dialog', { name: `${press} rest timer` });
    await rest.getByRole('button', { name: '2m 30s', exact: true }).tap();
    await enlargeText(page, '.rest-dialog-body', 1.3);
    expect(await cutOff(rest.locator('.rest-figure'))).toBe(false);
    for (const preset of await rest.locator('.rest-presets > .button').all()) expect(await cutOff(preset), await preset.innerText()).toBe(false);
  });
});

test('typing a note leaves room to read it: the rest slims down and the exercises step aside', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    await page.getByRole('spinbutton', { name: `${press} set 1 reps`, exact: true }).tap();
    await page.getByRole('dialog', { name: 'Reps & RIR' }).getByRole('button', { name: '8', exact: true }).tap();
    await page.getByRole('dialog', { name: 'Reps & RIR' }).getByRole('button', { name: 'Done', exact: true }).tap();
    await page.getByRole('button', { name: `Log ${press} set 1`, exact: true }).tap();
    const rest = page.getByRole('group', { name: 'Rest', exact: true });
    await expect(rest).toBeVisible();
    const before = await box(rest);
    for (const [width, height] of [[390, 844], [360, 640]] as const) {
      await page.setViewportSize({ width, height });
      await expect(page.locator('html')).not.toHaveAttribute('data-keyboard', 'open');
      const note = page.getByRole('textbox', { name: 'Exercise notes', exact: true });
      await note.tap();
      await note.fill('Seat height 4');
      // What is left of a phone's screen above its keyboard.
      await page.setViewportSize({ width, height: height - 300 });
      await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
      await expect(page.locator('.workout-exercise-strip-container')).toBeHidden();
      expect((await box(rest)).height).toBeLessThan(before.height / 2);
      await expect(rest.locator('.rest-dock-value').first()).toBeVisible();
      expect((await box(page.locator('.workout-body'))).height).toBeGreaterThan(165);
      // The note and its Save both clear the rest, where a thumb can reach them.
      const save = await box(page.locator('.workout-note-drawer').getByRole('button', { name: 'Save changes', exact: true }));
      expect(save.y + save.height).toBeLessThanOrEqual((await box(rest)).y + 1);
      expect((await box(note)).y).toBeGreaterThanOrEqual((await box(page.locator('.workout-body'))).y - 1);
      await note.blur();
      await page.setViewportSize({ width, height });
      await expect(page.locator('.workout-exercise-strip-container')).toBeVisible();
    }
  }, { sets: 2, restSeconds: 120 });
});

test('a phone on its side shows the set being logged and a rest that fits the screen', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    await page.getByRole('spinbutton', { name: `${press} set 1 reps`, exact: true }).tap();
    await page.getByRole('dialog', { name: 'Reps & RIR' }).getByRole('button', { name: '8', exact: true }).tap();
    await page.getByRole('dialog', { name: 'Reps & RIR' }).getByRole('button', { name: 'Done', exact: true }).tap();
    for (const [width, height] of [[844, 390], [740, 360]] as const) {
      await page.setViewportSize({ width, height });
      const current = page.locator('.workout-set-row.current');
      const body = await box(page.locator('.workout-body'));
      const row = await box(current);
      expect(row.y + row.height, 'the set being logged, without scrolling').toBeLessThanOrEqual(body.y + body.height);
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await page.getByRole('button', { name: `Log ${press} set 1`, exact: true }).tap();
    const open = page.getByRole('button', { name: 'Show the rest full screen', exact: true });
    await expect(open).toBeVisible();
    await open.tap();
    const screen = page.locator('.rest-screen-body');
    for (const [width, height] of [[844, 390], [740, 360]] as const) {
      await page.setViewportSize({ width, height });
      const clock = await box(screen.locator('.rest-face:not(.lit) .rest-dock-value'));
      const words = await box(screen.locator('.rest-face:not(.lit) .rest-dock-next'));
      const controls = await box(screen.locator('.rest-dock-actions'));
      expect(inside(clock, width, height)).toBe(true);
      expect(words.y + words.height).toBeLessThanOrEqual(controls.y + 1);
      expect(controls.y + controls.height).toBeLessThanOrEqual(height + 1);
      for (const button of await screen.locator('.rest-dock-actions .button').all()) expect(inside(await box(button), width, height)).toBe(true);
    }
  }, { sets: 2, restSeconds: 120 });
});
