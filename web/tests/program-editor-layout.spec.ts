import { expect, test, type Page } from '@playwright/test';
import type { DraftSet, ProgramDraft } from '../src/types';
import { applySetType, type SetType } from '../src/lib/setTypes';
import { ensureStructureIds } from '../src/lib/programDraftWeeks';
import { signIn } from './signIn';
import { chooseTheme } from './settingsMenu';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', actionTimeout: 15000 });

const set = (type: SetType = 'normal', reps = 8): DraftSet => {
  const base: DraftSet = { repMin: reps, repMax: reps, targetRpe: 8, rir: '2', warmup: false,
    restSeconds: 90, tempo: null, loadText: null, notes: null, repsText: null, restText: null,
    repsSource: 'userEdited', rpeSource: 'userEdited', restSource: 'userEdited' };
  return { ...base, ...applySetType(base, type) };
};
const EVERY_TYPE: SetType[] = ['warmup', 'normal', 'dropset', 'myoreps', 'partials', 'lengthenedPartials', 'integratedPartials'];
const SQUAT = 'Barbell back squat';
const names = [SQUAT, 'Barbell bench press', 'Seated cable row', 'DB Incline Press'];

/// Twelve weeks, so the week strip scrolls, and a first exercise with a note, an alternative and every set type.
async function createProgram(page: Page, programName: string) {
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const catalog = await (await page.request.get('/api/exercises')).json() as { id: string; name: string }[];
  const draft: ProgramDraft = ensureStructureIds({ programName, workouts: Array.from({ length: 12 }, (_, week) => ({
    lineId: crypto.randomUUID(), week: week + 1, name: 'Full body', focus: null, notes: null,
    block: null, phase: null, phaseWeek: week + 1, isRestDay: false,
    exercises: names.map((name, index) => ({ lineId: crypto.randomUUID(), sourceName: name, exerciseId: catalog.find(item => item.name === name)!.id,
      notes: index === 0 ? 'Maintain pressure through the full range.' : null, sequenceGroup: '',
      substitutions: index === 0 ? ['DB Incline Press'] : [], restSeconds: 210, sets: index === 0 ? EVERY_TYPE.map(type => set(type)) : [set()] }))
  })) });
  const response = await page.request.post('/api/programs/from-editor', { headers, data: { draft, idempotencyId: crypto.randomUUID() } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id } = await response.json() as { id: string };
  return { id, remove: () => page.request.delete(`/api/programs/${id}`, { headers }) };
}

for (const theme of ['dark', 'light']) {
  test(`the program editor keeps its shape while a day is edited in ${theme}`, { tag: `@${theme}` }, async ({ page }, info) => {
    await signIn(page, 'e2e-responsive');
    await chooseTheme(page, theme);
    const programName = `Layout ${info.project.name} ${theme} ${Date.now()}`;
    const program = await createProgram(page, programName);
    try {
      await page.goto('/workouts');
      await page.locator('.library-program-card').filter({ hasText: programName })
        .getByRole('button', { name: `Actions for ${programName}`, exact: true }).click();
      await page.getByRole('menuitem', { name: 'Edit program', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Edit program', exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      expect((await page.locator('.pdl-day-badge').first().boundingBox())!.height).toBeGreaterThanOrEqual(52);
      await expect(page.locator('.pdl-preview-name').first()).toHaveCSS('font-weight', '400');
      // A day's exercise names stay on one line at every width, with the rest counted.
      const previews = await page.locator('.pdl-exercise-preview').filter({ visible: true }).evaluateAll(elements => elements.map(element => {
        const row = element.querySelector('.pdl-preview-row')!;
        return { height: row.getBoundingClientRect().height, line: row.querySelector('.pdl-preview-name')!.getBoundingClientRect().height,
          overflows: row.scrollWidth > row.clientWidth + 1, shown: row.querySelectorAll('.pdl-preview-name').length,
          more: row.querySelector('.pdl-preview-more')?.textContent ?? '' };
      }));
      expect(previews.length).toBeGreaterThan(0);
      for (const preview of previews) {
        expect(preview.height, JSON.stringify(preview)).toBeLessThanOrEqual(preview.line + 1);
        expect(preview.overflows, JSON.stringify(preview)).toBe(false);
        if (preview.shown < names.length) expect(preview.more).toBe(`+${names.length - preview.shown} more`);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath(`timeline-${theme}.png`), fullPage: true });

      await page.getByRole('button', { name: 'Full body', exact: true }).click();
      const dialog = page.locator('.day-detail-modal');
      // The day's name leads, then what it trains, then its exercises under a heading of their own.
      const top = async (selector: string) => (await dialog.locator(selector).first().boundingBox())!.y;
      expect(await top('.ids-day-name-field')).toBeLessThan(await top('.program-muscle-heading'));
      expect(await top('.program-muscle-grid')).toBeLessThan(await top('.day-exercises-heading'));
      expect(await top('.day-exercises-heading')).toBeLessThan(await top('.exercise-fold'));
      await expect(dialog.locator('.day-exercises')).toHaveCSS('border-top-width', '1px');
      await dialog.locator('.exercise-fold').filter({ hasText: SQUAT }).click();
      const first = dialog.locator('.import-exercise').first();
      await expect(first.locator('.iex-name')).toHaveText(SQUAT);

      // The program's own alternative leads the picker, and a swap can be taken back.
      const library = first.locator('.iex-library-field');
      await library.getByRole('button').click();
      const picker = page.getByRole('dialog', { name: `Choose exercise for ${SQUAT}` });
      await expect(picker.getByText('Recommended in your program')).toBeVisible();
      await picker.getByRole('textbox', { name: 'Search exercises' }).fill('DB Incline Press');
      await picker.getByRole('button', { name: 'Swap DB Incline Press' }).click();
      await expect(first.locator('.iex-name')).toHaveText('DB Incline Press');
      await first.getByRole('button', { name: 'Actions for DB Incline Press' }).click();
      await page.getByRole('menuitem', { name: 'Restore default' }).click();
      await expect(first.locator('.iex-name')).toHaveText(SQUAT);

      const badges = (await first.locator('.iex-muscle-badges').boundingBox())!;
      const field = (await library.boundingBox())!;
      expect(Math.abs(badges.x - field.x)).toBeLessThan(1);
      expect(badges.y).toBeGreaterThan(field.y);

      const widthsOf = (selector: string) => first.locator(selector).filter({ visible: true })
        .evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width));
      const widths = await widthsOf('.iex-set-row input[type="number"]');
      expect(Math.max(...widths) - Math.min(...widths), 'warm-ups, reps and techniques share numeric sizes').toBeLessThan(1);
      expect(Math.min(...widths)).toBeGreaterThanOrEqual(44);
      const types = await widthsOf('.set-type-select .custom-select-trigger');
      expect(types).toHaveLength(EVERY_TYPE.length);
      expect(Math.max(...types) - Math.min(...types)).toBeLessThan(1);

      const mode = first.getByRole('group', { name: `Rep target for ${SQUAT}`, exact: true });
      await mode.getByRole('button', { name: 'Range', exact: true }).click();
      const max = first.getByRole('spinbutton', { name: `${SQUAT} set 1 max reps`, exact: true });
      const remembered = await max.inputValue();
      await mode.getByRole('button', { name: 'Exact', exact: true }).click();
      await mode.getByRole('button', { name: 'Range', exact: true }).click();
      await expect(max).toHaveValue(remembered);
      expect((await widthsOf('.rep-range-inputs input')).every(width => Math.abs(width - widths[0]) < 1)).toBe(true);
      expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      await first.locator('.iex-prescription-toolbar').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`prescriptions-${theme}.png`) });
      await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
      await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
    } finally {
      await program.remove();
    }
  });
}
