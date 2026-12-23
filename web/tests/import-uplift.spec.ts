import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DraftSet, Exercise, ImportDraft, ImportView } from '../src/types';
import { applySetType, type SetType } from '../src/lib/importSetTypes';
import { ensureStructureIds } from '../src/lib/importDraftWeeks';
import { signIn } from './signIn';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const set = (type: SetType = 'normal', reps = 8): DraftSet => {
  const base: DraftSet = { repMin: reps, repMax: reps, targetRpe: 8, rir: '2', warmup: false,
    restSeconds: 90, tempo: null, loadText: null, notes: null, repsText: null, restText: null,
    repsSource: 'userEdited', rpeSource: 'userEdited', restSource: 'userEdited' };
  return { ...base, ...applySetType(base, type) };
};
const catalog: Exercise[] = [
  { id: 'squat', slug: 'back-squat', name: 'Back Squat', muscle: 'Quads', secondaryMuscles: ['Glutes', 'Hamstrings'],
    equipment: 'Barbell', aliases: [], loadStepKg: 2.5, trackingMode: 'reps', requires: ['rack'] },
  { id: 'pinch', slug: 'plate-pinch', name: 'Plate Pinch', muscle: 'Forearms', equipment: 'Plate', aliases: [], loadStepKg: 1, trackingMode: 'duration' }
];
const names = ['BACK SQUAT', 'BARBELL BENCH PRESS', 'WIDE-GRIP LAT PULLDOWN', 'SLIDING LEG CURL', 'PLATE PINCH'];
const draft: ImportDraft = ensureStructureIds({ programName: 'Powerbuilding review layout', workouts: Array.from({ length: 12 }, (_, week) => ({
  lineId: `day-${week}`, week: week + 1, name: 'Full Body 1', focus: null, notes: null,
  block: null, phase: null, phaseWeek: week + 1, isRestDay: false,
  exercises: names.map((sourceName, index) => ({ lineId: `exercise-${week}-${index}`, sourceName,
    exerciseId: index === 0 ? 'squat' : index === 4 ? 'pinch' : null, notes: index === 0 ? 'Maintain pressure through the full range.' : null,
    sequenceGroup: '', substitutions: index === 0 ? ['Plate Pinch'] : [], restSeconds: 210,
    sets: index === 0 ? (['warmup', 'normal', 'dropset', 'myoreps', 'partials', 'lengthenedPartials', 'integratedPartials'] as SetType[]).map(type => set(type))
      : [set('normal', index === 4 ? 45 : 8)] }))
})) });

test('opens an issue at the exercise and saves a manual resolution', async ({ page }, info) => {
  await signIn(page, 'e2e-responsive');
  const launch = await (await page.request.get('/api/bootstrap/launch')).json();
  const exercise = { ...draft.workouts[0].exercises[0], notes: 'Push these all very hard. Go to true failure.',
    sets: [set('warmup'), ...Array.from({ length: 3 }, () => ({ ...set('amrap'), targetRpe: 9, rir: '1' }))] };
  const reviewDraft = { ...draft, workouts: [{ ...draft.workouts[0], exercises: [exercise] }] };
  let view: ImportView = { id: '00000000-0000-4000-8000-000000000092', status: 'ready', stage: 'done',
    fileName: 'Review.json', pages: 0, error: '', created: '2026-10-14T00:00:00Z', model: 'external',
    unresolvedCount: 0, draft: reviewDraft, unresolved: [], acceptable: false, programId: null, revision: 1,
    reviewIssues: [{ code: 'effort_instruction_conflict', message: 'The coaching says every set goes to failure, but the printed effort prescribes reps in reserve.',
      severity: 'warning', workoutLineId: 'day-0', exerciseLineId: 'exercise-0-0', setIndex: 1, targetField: 'targetRpe' }] };
  launch.exercises = catalog;
  launch.preferences = { ...launch.preferences, trackRir: true };
  await page.route('**/api/bootstrap/launch', route => route.fulfill({ json: { ...launch, imports: [view] } }));
  await page.route('**/api/exercises', route => route.fulfill({ json: catalog }));
  await page.route('**/api/imports', route => route.fulfill({ json: [view] }));
  await page.route(`**/api/imports/${view.id}`, route => route.fulfill({ json: view }));
  await page.route(`**/api/imports/${view.id}/days`, async route => {
    const payload = route.request().postDataJSON() as { days: typeof reviewDraft.workouts; revision: number };
    expect(payload.revision).toBe(1);
    const saved = payload.days[0].exercises[0];
    expect(saved.notes).toBe('Follow the listed effort targets.');
    view = { ...view, revision: 2, acceptable: true, reviewIssues: [], draft: { ...reviewDraft, workouts: payload.days } };
    await route.fulfill({ json: view });
  });
  await page.goto('/import');
  await page.getByRole('button', { name: /Fix issue: The coaching says every set goes to failure/ }).click();
  const dayModal = page.getByRole('dialog').filter({ has: page.locator('.day-detail-modal-body') });
  const rirField = dayModal.locator('[data-import-field="targetRpe"][data-import-set-index="1"]').filter({ visible: true });
  const rirControl = rirField.locator('.rpe-control');
  await expect(rirControl).toHaveClass(/issue-focus/);
  await expect(rirField).not.toHaveClass(/issue-focus/);
  // The exercise heading is what Fix brings to the top; on a phone the card's library, muscle and
  // note rows can push the highlighted set below the fold, where the lifter scrolls on to it.
  await expect(dayModal.locator('[data-import-exercise="exercise-0-0"] .iex-name')).toBeInViewport();
  if (info.project.name === 'desktop') await expect(rirControl).toBeInViewport();
  const geometry = await rirControl.evaluate(element => ({
    radius: parseFloat(getComputedStyle(element).borderTopLeftRadius),
    width: element.getBoundingClientRect().width
  }));
  expect(geometry.radius).toBeGreaterThanOrEqual(geometry.width / 2);
  await page.screenshot({ path: info.outputPath('rir-highlight.png') });
  await expect(page.getByRole('button', { name: /Use listed RIR/ })).toHaveCount(0);
  const card = dayModal.locator('[data-import-exercise="exercise-0-0"]');
  const position = await card.evaluate(el => ({ top: el.getBoundingClientRect().top, bodyTop: el.closest('.day-detail-modal-body')!.getBoundingClientRect().top }));
  expect(position.top - position.bodyTop).toBeLessThan(30);
  await card.getByRole('textbox', { name: 'Description' }).fill('Follow the listed effort targets.');
  await dayModal.getByRole('button', { name: 'Save changes', exact: true }).click();
  await dayModal.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(page.getByText('The effort instructions disagree')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Accept and create program' })).toBeEnabled();
});

test.describe('finishing an import', () => {
  test.use({ reducedMotion: 'no-preference' });
  test('a tap made while the lists refresh opens the day', async ({ page }) => {
    await signIn(page, 'e2e-responsive');
    const launch = await (await page.request.get('/api/bootstrap/launch')).json();
    const view: ImportView = { id: '00000000-0000-4000-8000-000000000094', status: 'ready', stage: 'done',
      fileName: 'Finished.json', pages: 0, error: '', created: '2026-10-14T00:00:00Z', model: 'external',
      unresolvedCount: 0, draft, unresolved: [], acceptable: true, programId: null, revision: 1, reviewIssues: [] };
    launch.exercises = catalog;
    let uploaded = false;
    let release = () => { /* set below */ };
    const refreshed = new Promise<void>(done => { release = done; });
    const list = () => uploaded ? [view] : [];
    await page.route('**/api/bootstrap/launch', async route => {
      if (uploaded) await refreshed;
      await route.fulfill({ json: { ...launch, imports: list() } });
    });
    await page.route('**/api/exercises', route => route.fulfill({ json: catalog }));
    await page.route('**/api/imports', async route => {
      if (uploaded) await refreshed;
      await route.fulfill({ json: list() });
    });
    await page.route(`**/api/imports/${view.id}`, route => route.fulfill({ json: view }));
    await page.route('**/api/imports/external', route => { uploaded = true; return route.fulfill({ json: view }); });
    await page.goto('/import');
    await page.getByLabel('Program JSON file').setInputFiles({ name: view.fileName, mimeType: 'application/json', buffer: Buffer.from('{}') });
    const day = page.locator('.draft-day-summary').first();
    await expect(day).toBeVisible();
    await day.scrollIntoViewIfNeeded();
    // The review can be used before the lists behind it have refreshed, so a finger may be down
    // when they finish. Nothing may move out from under it.
    const box = (await day.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    release();
    await expect(page.getByText('Import complete!')).toBeVisible();
    await page.waitForTimeout(700);
    const after = (await day.boundingBox())!;
    await page.mouse.up();
    expect(Math.abs(after.y - box.y), 'the row stays where it was pressed').toBeLessThan(1);
    await expect(page.locator('.day-detail-modal-body')).toBeVisible();
  });
});

for (const motion of ['reduce', 'no-preference'] as const) {
  test.describe(`issue on a later exercise with many sets (${motion} motion)`, () => {
    test.use({ reducedMotion: motion });
    test('stops with the exercise heading at the top', async ({ page }) => {
      await signIn(page, 'e2e-responsive');
      const launch = await (await page.request.get('/api/bootstrap/launch')).json();
      const longSets = Array.from({ length: 9 }, () => set('normal', 8));
      const day = { ...draft.workouts[0], exercises: draft.workouts[0].exercises.slice(0, 4)
        .map(exercise => ({ ...exercise, sets: longSets })) };
      const view: ImportView = { id: '00000000-0000-4000-8000-000000000093', status: 'ready', stage: 'done',
        fileName: 'Long.json', pages: 0, error: '', created: '2026-10-14T00:00:00Z', model: 'external',
        unresolvedCount: 0, draft: { ...draft, workouts: [day] }, unresolved: [], acceptable: false, programId: null, revision: 1,
        reviewIssues: [{ code: 'effort_instruction_conflict', message: 'The effort on the last sets disagrees with the note.',
          severity: 'warning', workoutLineId: day.lineId, exerciseLineId: 'exercise-0-2', setIndex: 7, targetField: 'targetRpe' }] };
      launch.exercises = catalog;
      launch.preferences = { ...launch.preferences, trackRir: true };
      await page.route('**/api/bootstrap/launch', route => route.fulfill({ json: { ...launch, imports: [view] } }));
      await page.route('**/api/exercises', route => route.fulfill({ json: catalog }));
      await page.route('**/api/imports', route => route.fulfill({ json: [view] }));
      await page.route(`**/api/imports/${view.id}`, route => route.fulfill({ json: view }));
      await page.goto('/import');
      await page.getByRole('button', { name: /Fix issue: The effort on the last sets/ }).click();
      const dayModal = page.getByRole('dialog').filter({ has: page.locator('.day-detail-modal-body') });
      const card = dayModal.locator('[data-import-exercise="exercise-0-2"]');
      await expect(card).toBeVisible();
      // Let any smooth scroll finish before measuring where it stopped.
      await page.waitForTimeout(1200);
      const offset = await card.evaluate(el => {
        let scroller: HTMLElement | null = el.parentElement;
        while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
        const top = scroller ? scroller.getBoundingClientRect().top : 0;
        return el.getBoundingClientRect().top - top;
      });
      expect(offset).toBeGreaterThanOrEqual(-1);
      expect(offset).toBeLessThan(40);
      await expect(card.locator('.iex-name')).toBeInViewport();
    });
  });
}

for (const theme of ['dark', 'light']) {
  test(`import review geometry and editing in ${theme}`, async ({ page }, info) => {
    await signIn(page, 'e2e-responsive');
    const launch = await (await page.request.get('/api/bootstrap/launch')).json();
    let view: ImportView = { id: '00000000-0000-4000-8000-000000000091', status: 'ready', stage: 'done',
      fileName: 'Powerbuilding review.json', pages: 0, error: '', created: '2026-10-14T00:00:00Z', model: 'external',
      unresolvedCount: 0, draft, unresolved: [],
      acceptable: true, programId: null, reviewIssues: [
        { code: 'external_uncertainty', message: 'BACK SQUAT: Working sets are printed as a range (1-3); used the lowest set count (1)', severity: 'info', sourcePage: 3, workoutLineId: 'day-0', exerciseLineId: 'exercise-0-0' },
        { code: 'external_uncertainty', message: 'BACK SQUAT: Check the movement', severity: 'info', sourcePage: 3, workoutLineId: 'day-0', exerciseLineId: 'exercise-0-0' },
        { code: 'external_uncertainty', message: 'WIDE-GRIP LAT PULLDOWN: Check the movement', severity: 'info', sourcePage: 3, workoutLineId: 'day-0', exerciseLineId: 'exercise-0-2' },
        { code: 'external_uncertainty', message: 'BACK SQUAT, set 2: Check reps', severity: 'info', sourcePage: 3, workoutLineId: 'day-0', exerciseLineId: 'exercise-0-0', setIndex: 1 },
        { code: 'external_uncertainty', message: 'Check the set count', severity: 'info' }
      ], revision: 1 };
    launch.activeWorkout = null;
    launch.exercises = catalog;
    launch.gym = { active: { id: 'gym', name: 'Lalaport', active: true, revision: 1,
      missingEquipment: ['rack'], exerciseOverrides: {} }, profiles: [{ id: 'gym', name: 'Lalaport' }],
      missingLabels: { rack: 'Rack' } };
    launch.preferences = { ...launch.preferences, theme, trackRir: true };
    await page.route('**/api/bootstrap/launch', route => route.fulfill({ json: { ...launch, imports: [view] } }));
    await page.route('**/api/exercises', route => route.fulfill({ json: catalog }));
    await page.route('**/api/imports', route => route.fulfill({ json: [view] }));
    await page.route(`**/api/imports/${view.id}`, route => route.fulfill({ json: view }));
    await page.route(`**/api/imports/${view.id}/**`, route => route.fulfill({ json: view }));
    await page.goto('/import');
    await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeVisible();
    await expect(page.getByText('Check the set count')).toBeVisible();
    await expect(page.getByText('Review needed', { exact: true })).toBeVisible();
    const acknowledge = page.getByRole('checkbox', { name: 'I reviewed these uncertain details.' });
    // While the review blocks, the action slot is the way into it rather than a disabled Accept.
    await expect(page.getByRole('button', { name: /^Review \d+ (detail|details|item|items)$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accept and create program' })).toHaveCount(0);
    const screenshotDir = resolve('..', 'artifacts', 'uncertainty-ui-screenshots');
    mkdirSync(screenshotDir, { recursive: true });
    await page.evaluate(() => { document.querySelector('.irev-uncertainty')?.scrollIntoView({ block: 'center' }); });
    await page.locator('.irev-uncertainty').screenshot({ path: join(screenshotDir, `${info.project.name}-uncertainty-unconfirmed-${theme}.png`) });
    await page.locator('.irev-panel').screenshot({ path: join(screenshotDir, `${info.project.name}-review-panel-unconfirmed-${theme}.png`) });

    // Inspect working sets range -> opens Day modal and highlights set prescriptions, not rest timer
    await page.getByRole('button', { name: /Inspect BACK SQUAT: Working sets/i }).click();
    const dayModal = page.getByRole('dialog').filter({ has: page.locator('.day-detail-modal-body') });
    await expect(dayModal).toBeVisible();
    const setsList = dayModal.locator('[data-import-field="sets"]').first();
    await expect(setsList).toHaveClass(/issue-focus/);
    const restField = dayModal.locator('[data-import-field="rest"]').first();
    await expect(restField).not.toHaveClass(/issue-focus/);
    await expect(setsList).toBeInViewport();
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(screenshotDir, `${info.project.name}-inspect-sets-${theme}.png`) });
    await dayModal.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(dayModal).toBeHidden();

    // Inspect exercise movement -> opens Day modal and highlights exercise card, not rest timer
    await page.getByRole('button', { name: /Inspect BACK SQUAT: Check the movement/i }).click();
    await expect(dayModal).toBeVisible();
    const exerciseCard = dayModal.locator('[data-import-exercise="exercise-0-0"]');
    await expect(exerciseCard).toHaveClass(/issue-focus/);
    await expect(restField).not.toHaveClass(/issue-focus/);
    await expect(exerciseCard).toBeInViewport();
    await page.waitForTimeout(350);
    const cardTop = await exerciseCard.evaluate(card => {
      const body = card.closest('.day-detail-modal-body')!;
      return card.getBoundingClientRect().top - body.getBoundingClientRect().top;
    });
    expect(cardTop).toBeGreaterThanOrEqual(0);
    expect(cardTop).toBeLessThanOrEqual(32);
    await page.screenshot({ path: join(screenshotDir, `${info.project.name}-inspect-exercise-${theme}.png`) });
    await dayModal.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(dayModal).toBeHidden();

    await page.getByRole('button', { name: /Inspect WIDE-GRIP LAT PULLDOWN: Check the movement/i }).click();
    const laterCard = dayModal.locator('[data-import-exercise="exercise-0-2"]');
    await expect(laterCard).toHaveClass(/issue-focus/);
    const laterTop = await laterCard.evaluate(card => card.getBoundingClientRect().top
      - card.closest('.day-detail-modal-body')!.getBoundingClientRect().top);
    expect(laterTop).toBeGreaterThanOrEqual(0);
    expect(laterTop).toBeLessThanOrEqual(32);
    // Only the body scrolls to the exercise: a scrolled dialog frame hid the header and muscle tiles
    // out of reach above it and left a gap below the footer.
    const frameScroll = await dayModal.evaluate(dialog => {
      let offset = 0;
      // The review page itself was scrolled to the list, so the walk stops below the document.
      for (let node = dialog.querySelector('.day-detail-modal-body')?.parentElement ?? null; node && node !== document.body; node = node.parentElement) {
        offset += node.scrollTop;
      }
      return offset;
    });
    expect(frameScroll).toBe(0);
    await expect(dayModal.getByRole('button', { name: 'Close dialog', exact: true })).toBeInViewport();
    await dayModal.getByRole('button', { name: 'Close dialog', exact: true }).click();

    await acknowledge.check();
    await page.evaluate(() => { document.querySelector('.irev-uncertainty')?.scrollIntoView({ block: 'center' }); });
    await page.locator('.irev-uncertainty').screenshot({ path: join(screenshotDir, `${info.project.name}-uncertainty-confirmed-${theme}.png`) });
    await page.locator('.irev-panel').screenshot({ path: join(screenshotDir, `${info.project.name}-review-panel-confirmed-${theme}.png`) });
    await expect(page.getByText('Ready to create', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accept and create program' })).toBeEnabled();
    await page.evaluate(() => document.fonts.ready);
    const badge = page.locator('.pdl-day-badge').first();
    expect((await badge.boundingBox())!.height).toBeGreaterThanOrEqual(52);
    await expect(page.locator('.pdl-preview-name').first()).toHaveCSS('font-weight', '400');
    // A day's exercise names stay on one line at every width, with the rest counted.
    const previews = await page.locator('.pdl-exercise-preview').filter({ visible: true }).evaluateAll(elements => elements.map(element => {
      const row = element.querySelector('.pdl-preview-row')!;
      const name = row.querySelector('.pdl-preview-name')!;
      const shown = row.querySelectorAll('.pdl-preview-name').length;
      const more = row.querySelector('.pdl-preview-more')?.textContent ?? '';
      return { height: row.getBoundingClientRect().height, line: name.getBoundingClientRect().height,
        overflows: row.scrollWidth > row.clientWidth + 1, shown, more };
    }));
    expect(previews.length).toBeGreaterThan(0);
    for (const preview of previews) {
      expect(preview.height, JSON.stringify(preview)).toBeLessThanOrEqual(preview.line + 1);
      expect(preview.overflows, JSON.stringify(preview)).toBe(false);
      if (preview.shown < names.length) expect(preview.more).toBe(`+${names.length - preview.shown} more`);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`timeline-${theme}.png`), fullPage: true });
    await expect(page.getByText('Lalaport', { exact: true })).toBeVisible();
    await expect(page.getByText('Missing: Rack')).toBeVisible();
    await page.getByRole('button', { name: 'Replace BACK SQUAT' }).click();
    const dialog = page.getByRole('dialog').filter({ has: page.locator('.day-detail-modal-body') });
    await expect(dialog).toBeVisible();
    const first = dialog.locator('.import-exercise').first();
    await expect(first.locator('.iex-name')).toHaveText('Back Squat');
    await expect(first.getByRole('group', { name: 'Substitutions for Back Squat' })).toHaveCount(0);
    await expect(first.getByRole('textbox', { name: 'Exercise name' })).toHaveCount(0);
    const badges = first.locator('.iex-muscle-badges');
    const library = first.locator('.iex-library-field');
    await library.getByRole('button').click();
    const picker = page.getByRole('dialog', { name: 'Choose exercise for Back Squat' });
    await expect(picker).toBeVisible();
    await expect(picker.getByText('Recommended in your program')).toBeVisible();
    const candidate = picker.locator('.picker-card').filter({ hasText: 'Plate Pinch' });
    const beforeHover = await candidate.evaluate(el => ({ transform: getComputedStyle(el).transform, background: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderColor, shadow: getComputedStyle(el).boxShadow }));
    if (info.project.name === 'desktop') {
      await candidate.hover();
      const afterHover = await candidate.evaluate(el => ({ transform: getComputedStyle(el).transform, background: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderColor, shadow: getComputedStyle(el).boxShadow }));
      expect(afterHover).toEqual(beforeHover);
    }
    await picker.getByRole('textbox', { name: 'Search exercises' }).fill('Plate Pinch');
    await expect(picker.getByRole('button', { name: 'Swap Plate Pinch' })).toBeVisible();
    await picker.getByRole('button', { name: 'Swap Plate Pinch' }).click();
    await expect(first.locator('.iex-name')).toHaveText('Plate Pinch');
    await first.getByRole('button', { name: 'Actions for Plate Pinch' }).click();
    await page.getByRole('menuitem', { name: 'Restore default' }).click();
    await expect(first.locator('.iex-name')).toHaveText('Back Squat');
    const badgeBounds = (await badges.boundingBox())!;
    const libraryBounds = (await library.boundingBox())!;
    expect(Math.abs(badgeBounds.x - libraryBounds.x)).toBeLessThan(1);
    expect(badgeBounds.y).toBeGreaterThan(libraryBounds.y);
    const widths = await dialog.locator('.iex-set-row input[type="number"]').filter({ visible: true }).evaluateAll(inputs => inputs.map(input => input.getBoundingClientRect().width));
    const geometry = await dialog.locator('.iex-set-row input[type="number"]').filter({ visible: true }).evaluateAll(inputs => inputs.map(input => ({
      name: input.getAttribute('name'), width: input.getBoundingClientRect().width,
      wrapper: input.parentElement!.getBoundingClientRect().width,
      field: input.closest('.rep-prescription-field')!.getBoundingClientRect().width
    })));
    writeFileSync(info.outputPath('numeric-geometry.json'), JSON.stringify(geometry, null, 2));
    await page.screenshot({ path: info.outputPath(`day-${theme}.png`) });
    expect(Math.max(...widths) - Math.min(...widths), 'reps, time, warm-ups and techniques share numeric sizes').toBeLessThan(1);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(44);
    const types = await first.locator('.set-type-select .custom-select-trigger').filter({ visible: true }).evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width));
    expect(Math.max(...types) - Math.min(...types)).toBeLessThan(1);
    const mode = first.getByRole('group', { name: 'Rep target for Back Squat', exact: true });
    await mode.getByRole('button', { name: 'Range', exact: true }).click();
    const max = first.getByRole('spinbutton', { name: 'Back Squat set 1 max reps', exact: true });
    const remembered = await max.inputValue();
    await mode.getByRole('button', { name: 'Exact', exact: true }).click();
    await mode.getByRole('button', { name: 'Range', exact: true }).click();
    await expect(max).toHaveValue(remembered);
    const rangeWidths = await first.locator('.rep-range-inputs input').filter({ visible: true }).evaluateAll(inputs => inputs.map(input => input.getBoundingClientRect().width));
    expect(rangeWidths.every(width => Math.abs(width - widths[0]) < 1)).toBe(true);
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await first.locator('.iex-prescription-toolbar').scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`prescriptions-${theme}.png`) });
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  });
}
