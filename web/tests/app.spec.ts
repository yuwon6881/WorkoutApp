import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { join } from 'node:path';
import { signIn as auth } from './signIn';
import { openSettingsSection } from './settingsMenu';

const USER = 'e2e-lifter';

for (const [logHold, recoveryAvailable] of [[true, true], [false, true], [true, false]]) test(`off-screen countdown persists and finish respects explicit logging (logged=${logHold}, recovery=${recoveryAvailable})`, async ({ page }, info) => {
  await signIn(page);
  await clearTimerFixture(page);
  if (!recoveryAvailable) await page.addInitScript(() => {
    if (location.pathname.startsWith('/__e2e-cleanup-')) return;
    Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Storage denied by test', 'SecurityError'); } });
  });
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const name = `Offscreen hold ${info.project.name} ${Date.now()}`;
  const created = await page.request.post('/api/exercises/custom', { headers, data: {
    name, muscle: 'Core', equipment: 'Bodyweight', loadModel: 'reps_only', trackingMode: 'duration'
  } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const hold = await created.json();
  let templateId: string | undefined;
  let sessionId: string | undefined;
  try {
    const catalog = await (await page.request.get('/api/exercises')).json();
    const bench = catalog.find((row: { slug: string }) => row.slug === 'barbell-bench-press')
      ?? catalog.find((row: { trackingMode?: string }) => row.trackingMode !== 'duration');
    const template = await page.request.post('/api/templates', { headers, data: {
      name, focus: '', note: '', exercises: [
        { exerciseId: hold.id, sourceName: name, sets: [{ repMin: null, repMax: null, repsText: '5 sec', targetRpe: 8, restSeconds: 0 }] },
        { exerciseId: bench.id, sourceName: bench.name, sets: [{ repMin: 8, repMax: 8, targetRpe: 8, restSeconds: 0 }] }
      ]
    } });
    expect(template.ok(), await template.text()).toBeTruthy();
    templateId = (await template.json()).id;
    const started = await page.request.post('/api/workouts', { headers, data: { templateId } });
    expect(started.ok(), await started.text()).toBeTruthy();
    const session = await started.json();
    sessionId = session.id;
    await page.goto('/');
    if (!recoveryAvailable) await page.getByRole('button', { name: `Resume ${name}`, exact: true }).click();
    let sheet = page.getByRole('dialog', { name, exact: true });
    await sheet.locator('.time-cell input').click();
    await page.getByRole('dialog', { name: 'Set duration' }).getByRole('button', { name: 'Start 0:05 timer', exact: true }).click();
    await sheet.getByRole('tab', { name: `${bench.name}, 0 of 1 sets completed`, exact: true }).click();
    await expect(sheet.locator('.time-cell input')).toHaveCount(0);
    await expect.poll(async () => {
      const saved = await (await page.request.get(`/api/workouts/${sessionId}`)).json();
      return saved.exercises[0].sets[0].durationSeconds;
    }, { timeout: 25000 }).toBe(5);
    const unlogged = await (await page.request.get(`/api/workouts/${sessionId}`)).json();
    expect(unlogged.exercises[0].sets[0].done).toBe(false);
    await page.reload();
    if (!recoveryAvailable) await page.getByRole('button', { name: `Resume ${name}`, exact: true }).click();
    sheet = page.getByRole('dialog', { name, exact: true });
    await sheet.getByRole('tab', { name: `${name}, 0 of 1 sets completed`, exact: true }).click();
    await expect(sheet.locator('.time-cell input')).toHaveValue('0:05');
    await sheet.screenshot({ path: info.outputPath('completed-hold.png') });
    if (logHold) await sheet.getByRole('button', { name: `Log ${name} set 1`, exact: true }).click();
    await sheet.getByRole('tab', { name: `${bench.name}, 0 of 1 sets completed`, exact: true }).click();
    await sheet.getByRole('button', { name: `Log ${bench.name} set 1`, exact: true }).click();
    await expect.poll(async () => {
      const saved = await (await page.request.get(`/api/workouts/${sessionId}`)).json();
      return saved.exercises.find((exercise: { exerciseId: string }) => exercise.exerciseId === bench.id)?.sets[0].done;
    }).toBe(true);
    await expect(sheet).toBeVisible();
    if (logHold) await sheet.getByRole('button', { name: 'Finish workout', exact: true }).click();
    else {
      await sheet.getByRole('button', { name: 'Workout options', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Finish workout', exact: true }).click();
    }
    await page.getByRole('dialog', { name: 'Finish your workout?', exact: true }).getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect.poll(async () => (await (await page.request.get(`/api/workouts/${sessionId}`)).json()).active).toBe(false);
    const finished = await (await page.request.get(`/api/workouts/${sessionId}`)).json();
    const savedHold = finished.exercises.find((exercise: { exerciseId: string }) => exercise.exerciseId === hold.id);
    if (logHold) expect(savedHold.sets[0]).toMatchObject({ done: true, durationSeconds: 5 });
    else expect(savedHold).toBeUndefined();
  } finally {
    await clearTimerFixture(page);
    if (sessionId) await page.request.delete(`/api/workouts/${sessionId}`, { headers });
    if (templateId) await page.request.delete(`/api/templates/${templateId}`, { headers });
    await page.request.delete(`/api/exercises/custom/${hold.id}`, { headers });
  }
});

async function clearTimerFixture(page: Page) {
  try { await clearActiveWorkout(page); }
  catch (failure) {
    if (!String(failure).includes('ERR_ABORTED')) throw failure;
    // The PWA's initial claim can supersede this fixture navigation once.
    await clearActiveWorkout(page);
  }
}

test('audit regression: running timed sets log directly and zero reps stay out of the draft', async ({ page }, info) => {
  await signIn(page);
  await clearActiveWorkout(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const name = `Timed audit ${info.project.name} ${Date.now()}`;
  const created = await page.request.post('/api/exercises/custom', { headers, data: {
    name, muscle: 'Core', equipment: 'Bodyweight', loadModel: 'reps_only', trackingMode: 'duration'
  } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const exercise = await created.json();
  let templateId: string | null = null;
  try {
    const catalog = await (await page.request.get('/api/exercises')).json();
    const bench = catalog.find((row: { slug: string }) => row.slug === 'barbell-bench-press') ?? catalog.find((row: { trackingMode?: string }) => row.trackingMode !== 'duration');
    const prescription = { repMin: null, repMax: null, targetRpe: 8, restSeconds: 0,
      tempo: null, loadText: null, notes: null, repsText: '45 sec', restText: null, rir: null, warmup: false,
      repsSource: 'userEdited', rpeSource: 'userEdited', restSource: 'userEdited' };
    const response = await page.request.post('/api/templates', { headers, data: {
      name: 'Audit logging', focus: 'Core', note: '', exercises: [
        { exerciseId: exercise.id, sourceName: name, sets: [prescription] },
        { exerciseId: bench.id, sourceName: bench.name, sets: [{ ...prescription, repsText: null, repMin: 8, repMax: 10 }] }
      ]
    } });
    expect(response.ok(), await response.text()).toBeTruthy();
    templateId = (await response.json()).id;
    const started = await page.request.post('/api/workouts', { headers, data: { templateId } });
    expect(started.ok(), await started.text()).toBeTruthy();
    const session = await started.json();
    await page.goto('/');
    const sheet = page.getByRole('dialog', { name: 'Audit logging', exact: true });
    await expect(sheet).toBeVisible();
    await sheet.locator('.time-cell input').click();
    await page.getByRole('dialog', { name: 'Set duration' }).getByRole('button', { name: 'Start 0:45 timer' }).click();
    await expect(sheet.locator('.time-cell input')).toHaveValue(/^0:(?:[0-3]\d|4[0-4]) left$/);
    await sheet.getByRole('button', { name: `Log ${name} set 1`, exact: true }).click();
    await expect.poll(async () => {
      const saved = await (await page.request.get(`/api/workouts/${session.id}`)).json();
      return saved.exercises[0].sets[0].done && saved.exercises[0].sets[0].durationSeconds >= 1;
    }).toBe(true);
    await sheet.getByRole('spinbutton', { name: `${bench.name} set 1 reps`, exact: true }).click();
    const keypad = page.getByRole('dialog', { name: /Reps/ });
    await keypad.getByRole('button', { name: '0', exact: true }).click();
    await keypad.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(keypad.getByRole('alert')).toContainText('between 1 and 1,000');
    if (await keypad.getByRole('radio').count()) {
      await keypad.getByRole('radio').first().click();
      await expect(keypad).toBeVisible();
    }
    await keypad.getByRole('button', { name: 'Delete last rep digit' }).click();
    await keypad.getByRole('button', { name: '8', exact: true }).click();
    await keypad.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(keypad).toBeHidden();
    await expect(sheet.getByRole('spinbutton', { name: `${bench.name} set 1 reps`, exact: true })).toHaveValue('8');
  } finally {
    await clearActiveWorkout(page);
    if (templateId) await page.request.delete(`/api/templates/${templateId}`, { headers });
    await page.request.delete(`/api/exercises/custom/${exercise.id}`, { headers });
  }
});

test('audit regression: concurrent SQLite authentication reads and writes remain available', async ({ page }) => {
  await signIn(page);
  const preferences = (await (await page.request.get('/api/bootstrap')).json()).preferences;
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  for (let pass = 0; pass < 3; pass++) {
    const responses = await Promise.all(Array.from({ length: 12 }, (_, index) => index % 3 === 0
      ? page.request.put('/api/preferences', { headers, data: preferences })
      : page.request.get(index % 3 === 1 ? '/api/bootstrap/launch' : '/api/history/summaries')));
    for (const response of responses) expect(response.ok(), await response.text()).toBeTruthy();
  }
});

test('unified plate defaults and active exercise menu keep weight editing available', async ({ page }, info) => {
  await signIn(page);
  await clearActiveWorkout(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const originalPreferences = (await (await page.request.get('/api/bootstrap')).json()).preferences;
  const overview = await (await page.request.get('/api/load-settings')).json();
  const originalPlate = overview.equipment.find((item: { group: string }) => item.group === 'barbell');
  const created: { id: string; name: string }[] = [];
  let templateId: string | null = null;
  try {
    for (const [equipment, loadModel] of [['Plate', 'external'], ['Bodyweight', 'full_bodyweight'], ['Medicine Ball', 'external']]) {
      const name = `Load rule ${equipment} ${info.project.name} ${Date.now()}`;
      const response = await page.request.post('/api/exercises/custom', { headers, data: { name, muscle: 'Back', equipment, loadModel } });
      expect(response.ok(), await response.text()).toBeTruthy();
      created.push(await response.json());
    }
    const medicine = await (await page.request.get(`/api/exercises/${created[2].id}/load-settings`)).json();
    expect(medicine.loadStepKg).toBe(1);

    for (const theme of ['dark', 'light']) {
      const preferences = await page.request.put('/api/preferences', { headers, data: { ...originalPreferences, unit: 'kg', theme } });
      expect(preferences.ok()).toBeTruthy();
      await page.goto('/settings/weights');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const panel = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Equipment defaults', exact: true }) });
      await expect(panel.getByRole('button', { name: 'Edit Plate-loaded weights', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Edit Plate weights', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Edit Added load weights', exact: true })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Weight stacks', exact: true })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Exercises with their own weights', exact: true })).toHaveCount(0);
      await panel.screenshot({ path: join(screenshotsDirectory, `load-defaults-${info.project.name}-${theme}.png`) });
      await panel.getByRole('button', { name: 'Edit Plate-loaded weights', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Plate-loaded weights', exact: true });
      await dialog.screenshot({ path: join(screenshotsDirectory, `increment-editor-${info.project.name}-${theme}.png`) });
      await dialog.getByRole('button', { name: 'Decrease increment', exact: true }).click();
      await expect(dialog.getByRole('textbox', { name: 'Weight increase (kg)', exact: true })).toHaveValue('2');
      await dialog.getByRole('button', { name: 'Increase increment', exact: true }).click();
      await expect(dialog.getByRole('textbox', { name: 'Weight increase (kg)', exact: true })).toHaveValue('2.5');
      await dialog.getByRole('button', { name: 'Set weights', exact: true }).click();
      await dialog.getByRole('button', { name: 'Available weights (kg)', exact: true }).click();
      const weightList = dialog.getByRole('listbox', { name: 'Available weights (kg)' });
      for (const value of ['2.5', '5', '7.5', '10']) await weightList.getByRole('option', { name: value + ' kg', exact: true }).click();
      await expect(weightList.getByRole('option', { name: '5 kg', exact: true })).toHaveAttribute('aria-selected', 'true');
      await dialog.getByRole('textbox', { name: 'Other weight (kg)', exact: true }).fill('3');
      await dialog.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(weightList.getByRole('option', { name: '3 kg', exact: true })).toHaveAttribute('aria-selected', 'true');
      const customWeight = weightList.getByRole('option', { name: '3 kg', exact: true });
      await customWeight.click();
      await expect(customWeight).toHaveAttribute('aria-selected', 'false');
      await expect(weightList.getByRole('option', { selected: true })).toHaveCount(4);
      const weight = weightList.getByRole('option', { name: '5 kg', exact: true });
      await weight.click();
      await expect(weight).toHaveAttribute('aria-selected', 'false');
      await expect(weight).not.toHaveClass(/highlighted/);
      await weight.click();
      await page.screenshot({ path: join(screenshotsDirectory, `weights-picker-open-${info.project.name}-${theme}.png`) });
      await dialog.getByRole('button', { name: 'Done', exact: true }).click();
      await expect(dialog.getByRole('button', { name: 'Available weights (kg)', exact: true })).toContainText('2.5 kg, 5 kg');
      await page.screenshot({ path: join(screenshotsDirectory, `weights-picker-closed-${info.project.name}-${theme}.png`) });
      await dialog.getByRole('button', { name: 'Fixed step', exact: true }).click();
      await dialog.getByRole('textbox', { name: 'Weight increase (kg)', exact: true }).fill('2.5');
      await expect.poll(() => dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBeTruthy();
      await page.screenshot({ path: join(screenshotsDirectory, `plate-editor-${info.project.name}-${theme}.png`) });
      await dialog.getByRole('button', { name: 'Save weights', exact: true }).click();
      await expect(dialog).toBeHidden();
    }
    for (const exercise of created.slice(0, 2)) {
      const rule = await (await page.request.get(`/api/exercises/${exercise.id}/load-settings`)).json();
      expect(rule.loadStepKg).toBe(2.5);
      expect(rule.source).toBe('equipment');
      expect(rule.inherited.equipmentGroup).toBe('barbell');
    }

    const templateResponse = await page.request.post('/api/templates', { headers, data: {
      name: `Weight menu ${info.project.name}`, exercises: [{ exerciseId: created[1].id, sourceName: created[1].name,
        sets: [{ repMin: 8, repMax: 12, targetRpe: 8, restSeconds: 90 }] }]
    } });
    expect(templateResponse.ok(), await templateResponse.text()).toBeTruthy();
    templateId = (await templateResponse.json()).id;
    const started = await page.request.post('/api/workouts', { headers, data: { templateId } });
    expect(started.ok(), await started.text()).toBeTruthy();
    await page.reload();
    await page.getByRole('button', { name: `Actions for ${created[1].name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Weight settings', exact: true }).click();
    const weights = page.getByRole('dialog', { name: `${created[1].name} weights`, exact: true });
    await weights.getByRole('textbox', { name: 'Weight increase (kg)', exact: true }).fill('1');
    await page.screenshot({ path: join(screenshotsDirectory, `active-weight-menu-${info.project.name}.png`) });
    await weights.getByRole('button', { name: 'Save weights', exact: true }).click();
    await expect(weights).toBeHidden();
    await expect(page.getByRole('button', { name: `Actions for ${created[1].name}`, exact: true })).toBeFocused();
    expect((await (await page.request.get(`/api/exercises/${created[1].id}/load-settings`)).json()).loadStepKg).toBe(1);
    await page.getByRole('button', { name: `Actions for ${created[1].name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Weight settings', exact: true }).click();
    await weights.getByRole('button', { name: 'Use default', exact: true }).click();
    await expect(weights).toBeHidden();
    await expect(page.getByRole('button', { name: `Actions for ${created[1].name}`, exact: true })).toBeFocused();
    expect((await (await page.request.get(`/api/exercises/${created[1].id}/load-settings`)).json()).loadStepKg).toBe(2.5);
    await page.getByRole('button', { name: `Actions for ${created[1].name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Weight settings', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(weights).toBeHidden();
    await expect(page.getByRole('button', { name: `Actions for ${created[1].name}`, exact: true })).toBeFocused();
  } finally {
    await clearActiveWorkout(page);
    if (templateId) await page.request.delete(`/api/templates/${templateId}`, { headers });
    for (const exercise of created) await page.request.delete(`/api/exercises/custom/${exercise.id}`, { headers });
    const current = (await (await page.request.get('/api/load-settings')).json()).equipment.find((item: { group: string }) => item.group === 'barbell');
    await page.request.put('/api/load-settings/equipment/barbell', { headers, data: {
      loadStepKg: originalPlate.ownStepKg, availableLoadsKg: originalPlate.ownAvailableLoadsKg, revision: current.revision
    } });
    await page.request.put('/api/preferences', { headers, data: originalPreferences });
  }
});

test('personal exercise weights support uneven lists and kg/lb switching', async ({ page }, testInfo) => {
  await signIn(page);
  const { preferences: originalPreferences } = await (await page.request.get('/api/bootstrap')).json();
  const gyms: { activeId: string; profiles: { id: string; name: string }[] } = await (await page.request.get('/api/gyms')).json();
  const gymName = gyms.profiles.find(profile => profile.id === gyms.activeId)!.name;
  const name = `Weight settings ${testInfo.project.name} ${Date.now()}`;
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const created = await page.request.post('/api/exercises/custom', {
    headers,
    data: { name, muscle: 'Biceps', equipment: 'Cable', loadStepKg: 2.5, loadModel: 'external' }
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const exercise = await created.json();
  async function preference(label: string) {
    const saved = page.waitForResponse(response => response.url().endsWith('/api/preferences') && response.request().method() === 'PUT');
    await page.getByRole('button', { name: label, exact: true }).click();
    expect((await saved).ok()).toBeTruthy();
  }
  try {
    for (const theme of ['dark', 'light']) {
      await page.goto('/settings/general');
      await preference('Kilograms (kg)');
      await preference(theme === 'dark' ? 'Dark' : 'Light');
      await page.goto('/exercises');
      await page.getByRole('textbox', { name: 'Search exercises', exact: true }).fill(name);
      await page.getByRole('button', { name: `View ${name} details`, exact: true }).click();
      const dialog = page.getByRole('dialog', { name, exact: true });
      await expect(dialog.getByRole('heading', { name: 'Not logged yet', exact: true })).toBeVisible();
      await expect(dialog.getByText('Complete a workout with ', { exact: false })).toBeVisible();
      await expect(dialog.getByRole('heading', { name: 'Progress', exact: true })).toHaveCount(0);
      await expect(dialog.locator('.detail-record-grid, .chart-table')).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Clear history', exact: true })).toHaveCount(0);
      await dialog.screenshot({ path: `${screenshotsDirectory}/exercise-empty-${testInfo.project.name}-${theme}.png` });
      await dialog.getByRole('button', { name: 'Setup', exact: true }).click();
      await dialog.getByRole('button', { name: 'Edit weights', exact: true }).click();
      const weights = page.getByRole('dialog', { name: `${name} weights`, exact: true });
      await expect(weights.getByRole('button', { name: 'Done', exact: true })).toHaveCount(0);
      await expect(weights.locator('.detail-record-grid, .detail-selectors')).toHaveCount(0);
      await weights.getByRole('button', { name: 'Set weights', exact: true }).click();
      await weights.getByRole('button', { name: 'Available weights (kg)', exact: true }).click();
      const list = weights.getByRole('listbox', { name: 'Available weights (kg)' });
      for (const value of ['5', '12.5', '20']) {
        const choice = list.getByRole('option', { name: value + ' kg', exact: true });
        if (await choice.getAttribute('aria-selected') !== 'true') await choice.click();
      }
      await weights.getByRole('button', { name: 'Done', exact: true }).click();
      await weights.getByRole('button', { name: 'Save weights', exact: true }).click();
      await expect(weights).toBeHidden();
      await expect(dialog.getByText(`5, 12.5, 20 kg · This exercise's setting · ${gymName}`, { exact: true })).toBeVisible();
      await dialog.getByRole('button', { name: 'Edit weights', exact: true }).click();
      await expect(weights.getByRole('button', { name: 'Available weights (kg)', exact: true })).toContainText('5 kg, 12.5 kg, 20 kg');
      await expect.poll(() => weights.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBeTruthy();
      await page.screenshot({ path: `${screenshotsDirectory}/exercise-weights-${testInfo.project.name}-${theme}.png` });
      await weights.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(weights).toBeHidden();
      await expect(dialog.getByRole('button', { name: 'Edit weights', exact: true })).toBeFocused();
      await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    }
    await page.goto('/settings/general');
    await preference('Pounds (lb)');
    await page.goto('/exercises');
    await page.getByRole('textbox', { name: 'Search exercises', exact: true }).fill(name);
    await page.getByRole('button', { name: `View ${name} details`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name, exact: true });
    await dialog.getByRole('button', { name: 'Setup', exact: true }).click();
    await expect(dialog.getByText(`11.02, 27.56, 44.09 lb · This exercise's setting · ${gymName}`, { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Edit weights', exact: true }).click();
    const weights = page.getByRole('dialog', { name: `${name} weights`, exact: true });
    await weights.getByRole('button', { name: 'Fixed step', exact: true }).click();
    await weights.getByRole('textbox', { name: 'Weight increase (lb)', exact: true }).fill('5');
    await weights.getByRole('button', { name: 'Save weights', exact: true }).click();
    await expect(weights).toBeHidden();
    await expect(dialog.getByText(`5 lb steps · This exercise's setting · ${gymName}`, { exact: true })).toBeVisible();
    const saved = await (await page.request.get(`/api/exercises/${exercise.id}/load-settings`)).json();
    expect(saved.loadStepKg).toBeCloseTo(5 / 2.2046226218, 8);
    await dialog.getByRole('button', { name: 'Edit weights', exact: true }).click();
    await weights.getByRole('button', { name: 'Use default', exact: true }).click();
    await expect(weights).toBeHidden();
    await expect(dialog.getByText(`5 lb steps · App default · ${gymName}`, { exact: true })).toBeVisible();
    // Old history remains usable even when the chosen chart range contains no points.
    const insight = await (await page.request.get(`/api/exercises/${exercise.id}/insight?range=3m&page=0&size=20`)).json();
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.route(`**/api/exercises/${exercise.id}/insight?*`, route => route.fulfill({ json: {
      ...insight, sessions: 1, totalHistoryRows: 1, points: [], history: [{
        sessionId: '00000000-0000-0000-0000-000000000001', sessionName: 'Earlier workout',
        date: '2025-01-01', setCount: 1, volumeKg: null, partial: true
      }]
    } }));
    // The History tab reads its own set-level page.
    await page.route(`**/api/exercises/${exercise.id}/history?*`, route => route.fulfill({ json: {
      page: 0, size: 20, totalRows: 1, rows: [{
        sessionId: '00000000-0000-0000-0000-000000000001', sessionName: 'Earlier workout',
        date: '2025-01-01', finishedAt: '2025-01-01T12:00:00Z', setCount: 1, volumeKg: null, partial: true,
        sets: [{ id: 'earlier-set', weightKg: null, reps: 12, durationSeconds: null, rpe: null, rir: null, warmup: false, resistanceMode: 'external' }]
      }]
    } }));
    // This installs a different history fixture without a server generation change. Begin a new
    // page so the previous empty-history result is not intentionally reused from the view cache.
    await page.reload();
    await page.getByRole('textbox', { name: 'Search exercises', exact: true }).fill(name);
    await page.getByRole('button', { name: `View ${name} details`, exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Progress', exact: true })).toBeVisible();
    await expect(dialog.getByText('No completed working sets in this range.', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('table', { name: 'Exercise progress table', exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'History', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Jan 1, 2025', exact: true })).toBeVisible();
    await expect(dialog.getByText('1 set', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Progress', exact: true })).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.request.delete(`/api/exercises/custom/${exercise.id}`, { headers });
    const restored = await page.request.put('/api/preferences', { headers, data: originalPreferences });
    expect(restored.ok()).toBeTruthy();
  }
});

test('one weight unit switch sticks and shows that unit\'s gym steps', async ({ page }) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const originalPreferences = (await (await page.request.get('/api/bootstrap')).json()).preferences;
  const dumbbellRule = async () => (await (await page.request.get('/api/load-settings?unit=kg')).json()).equipment
    .find((item: { group: string }) => item.group === 'dumbbell');
  const original = await dumbbellRule();
  async function saveDumbbell(loadStepKg: number | null, availableLoadsKg: number[] | null) {
    const response = await page.request.put('/api/load-settings/equipment/dumbbell', {
      headers, data: { loadStepKg, availableLoadsKg, revision: (await dumbbellRule()).revision, unit: 'kg' } });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
  try {
    expect((await page.request.put('/api/preferences', { headers, data: { ...originalPreferences, unit: 'kg' } })).ok()).toBeTruthy();
    await saveDumbbell(2, null);
    await page.goto('/settings/weights');
    const dumbbell = page.locator('#load-dumbbell-description');
    await expect(dumbbell).toHaveText('2 kg steps · Dumbbell default');

    // Hold the save so any read that races it would bring the old unit back.
    const order: string[] = [];
    page.on('request', request => {
      if (request.url().includes('/api/bootstrap/launch')) order.push('shell');
    });
    await page.route('**/api/preferences', async route => {
      if (route.request().method() === 'PUT') await new Promise(resolve => setTimeout(resolve, 1500));
      await route.continue();
      order.push(`saved ${route.request().postDataJSON().unit}`);
    });
    const pounds = page.getByRole('button', { name: 'Pounds (lb)', exact: true });
    const kilograms = page.getByRole('button', { name: 'Kilograms (kg)', exact: true });
    const reloaded = page.waitForResponse(response => response.url().includes('/api/bootstrap/launch'));
    await openSettingsSection(page, 'General');
    await pounds.click();
    await openSettingsSection(page, 'Equipment weights');
    await expect(dumbbell).toHaveText('5 lb steps · Dumbbell default');
    await reloaded;
    await openSettingsSection(page, 'General');
    await expect(pounds).toHaveAttribute('aria-pressed', 'true');
    await openSettingsSection(page, 'Equipment weights');
    await expect(dumbbell).toHaveText('5 lb steps · Dumbbell default');
    await expect(page.getByText(/4\.41 lb/)).toHaveCount(0);
    expect(order.indexOf('saved lb')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('shell')).toBeGreaterThan(order.indexOf('saved lb'));

    const reloadedAgain = page.waitForResponse(response => response.url().includes('/api/bootstrap/launch'));
    await openSettingsSection(page, 'General');
    await kilograms.click();
    await reloadedAgain;
    await expect(kilograms).toHaveAttribute('aria-pressed', 'true');
    await openSettingsSection(page, 'Equipment weights');
    await expect(dumbbell).toHaveText('2 kg steps · Dumbbell default');
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await saveDumbbell(original.ownStepKg, original.ownAvailableLoadsKg);
    expect((await page.request.put('/api/preferences', { headers, data: originalPreferences })).ok()).toBeTruthy();
  }
});

/// Saves an exercise's held edits. When the movement appears elsewhere the editor asks where the
/// change should go; the default (the same block) is what a mapping always did before.
async function saveExerciseChanges(page: Page, within: Locator, shot?: string) {
  await within.getByRole('button', { name: 'Save changes', exact: true }).click();
  const scope = page.getByRole('dialog', { name: /Save changes to \d+ exercises?/ });
  const asked = await scope.waitFor({ state: 'visible', timeout: 2000 }).then(() => true, () => false);
  if (asked) {
    if (shot) await page.screenshot({ path: join(screenshotsDirectory, shot) });
    await scope.getByRole('button', { name: /Save \d+ exercises?/ }).click();
    await expect(scope).toBeHidden({ timeout: 30000 });
  }
}

const screenshotsDirectory = process.env.WORKOUT_TEST_SCREENSHOTS || 'artifacts';


const signIn = (page: Page) => auth(page, USER);

/// The accent as the page resolves it, so colour checks follow the theme rather than one palette.
const accentColor = (page: Page) => page.evaluate(() => {
  const probe = document.createElement('span');
  probe.style.color = 'var(--accent)';
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
});

/// Each viewport project shares one account, so a workout a previous project left open has to
/// go before this one starts its own.
async function clearActiveWorkout(page: Page) {
  // Navigating to an empty same-origin page unloads the mounted app, preventing mounted hooks
  // and timers from racing direct cleanup and rewriting active recovery back to IndexedDB.
  const cleanupUrl = `/__e2e-cleanup-${Date.now()}`;
  await page.route(cleanupUrl, route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><html><body></body></html>' }));
  try {
    await page.goto(cleanupUrl);
    await page.evaluate(async () => {
      const headers = { 'X-Workout-Request': '1' };
      const response = await fetch('/api/workouts/active', { headers, cache: 'no-store' });
      if (!response.ok) throw new Error('Could not check for an existing E2E workout.');
      const active = await response.json();
      if (active) {
        const discarded = await fetch(`/api/workouts/${active.id}/discard`, { method: 'POST', headers });
        if (!discarded.ok) throw new Error('Could not discard the previous E2E workout.');
        const verified = await fetch('/api/workouts/active', { headers, cache: 'no-store' });
        if (!verified.ok || await verified.json()) throw new Error('The previous E2E workout is still active.');
      }
      const importsRes = await fetch('/api/imports', { headers, cache: 'no-store' });
      if (importsRes.ok) {
        const existingImports = await importsRes.json();
        for (const item of existingImports) {
          const discardedImport = await fetch(`/api/imports/${item.id}/discard`, { method: 'POST', headers });
          if (!discardedImport.ok) throw new Error(`Could not discard E2E import: ${discardedImport.status}`);
        }
      }

      // E2E cleanup mutates the server directly, so remove the corresponding device snapshot too.
      // This is fixture isolation; normal app flows always resolve recovery through the UI.
      const bootstrap = await fetch('/api/bootstrap', { headers, cache: 'no-store' });
      if (!bootstrap.ok) throw new Error('Could not load the E2E account for local cleanup.');
      const { account } = await bootstrap.json();
      const request = indexedDB.open('workout-recovery');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('Could not open E2E workout storage.'));
      });
      if (db.objectStoreNames.contains('active-sessions')) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('active-sessions', 'readwrite');
          tx.objectStore('active-sessions').delete(account.id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Could not clear E2E workout recovery.'));
          tx.onabort = () => reject(tx.error ?? new Error('E2E workout recovery cleanup was interrupted.'));
        });
      }
      db.close();
      try {
        for (const key of Object.keys(localStorage))
          if (key.startsWith(`workout.rest.v2:${account.id}:`)) localStorage.removeItem(key);
      } catch { /* Test cleanup remains valid if the browser blocks optional timer storage. */ }
    });
  } finally {
    await page.unroute(cleanupUrl);
  }
  // A reload keeps the current tab now that tabs have addresses, so cleanup returns to Overview.
  // Chrome now and then drops this load before sending it, while the service worker settles. The app is not
  // running on the blank page, so asking again cannot hide a fault of its own.
  await page.goto('/').catch(failure => {
    if (!String(failure).includes('ERR_ABORTED')) throw failure;
    return page.goto('/');
  });
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('button', { name: /^Resume / })).toBeHidden();
}

/// Reads the active workout straight from the server, which is the only place it exists.
const doneSetsOnServer = (page: Page) => page.evaluate(async () => {
  const response = await fetch('/api/workouts/active', { headers: { 'X-Workout-Request': '1' }, cache: 'no-store' });
  if (!response.ok) return -1;
  const active = await response.json();
  return active ? active.exercises.flatMap((e: { sets: { done: boolean }[] }) => e.sets).filter((s: { done: boolean }) => s.done).length : 0;
});

/// The rest clock reads "1:24 rest"; this is the number behind it.
async function restSeconds(clock: import('@playwright/test').Locator): Promise<number> {
  const text = (await clock.textContent()) ?? '';
  const match = /(\d+):(\d{2})/.exec(text);
  return match ? Number(match[1]) * 60 + Number(match[2]) : -1;
}

/// Muscle regions are irregular shapes, so the bounding-box centre can sit over the silhouette
/// behind them. This finds a point the browser actually hit-tests to the region and clicks there.
async function tapMuscleRegion(page: Page, muscle: string) {
  const region = page.locator(`.muscle-region[data-muscle="${muscle}"]`).first();
  await region.scrollIntoViewIfNeeded();
  const point = await region.evaluate(element => {
    const box = element.getBoundingClientRect();
    for (let ratioY = 0.2; ratioY <= 0.81; ratioY += 0.1) {
      for (let ratioX = 0.1; ratioX <= 0.91; ratioX += 0.05) {
        const x = box.left + box.width * ratioX;
        const y = box.top + box.height * ratioY;
        if (document.elementFromPoint(x, y) === element) return { x, y };
      }
    }
    return null;
  });
  if (!point) throw new Error(`No point on the map hit-tests to ${muscle}.`);
  await page.mouse.click(point.x, point.y);
}

/// Everything that starts a workout, a program or an import now lives behind one New menu.
async function openNewMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

async function openTab(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();
  await page.locator('.motion-scene').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished))).catch(() => {});
}

test.describe.configure({ mode: 'serial' });

test('a minimized workout stays minimized when an edit finishes syncing', async ({ page }, info) => {
  await signIn(page);
  await clearActiveWorkout(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const catalog: { id: string; name: string }[] = await (await page.request.get('/api/exercises')).json();
  const bench = catalog.find(item => item.name === 'Barbell bench press')!;
  const name = `Minimize sync ${info.project.name} ${Date.now()}`;
  const template = await page.request.post('/api/templates', { headers, data: {
    name, exercises: [{ exerciseId: bench.id, sourceName: bench.name, sets: [{ repMin: 8, repMax: 12, targetRpe: 8, restSeconds: 90 }] }]
  } });
  expect(template.ok(), await template.text()).toBeTruthy();
  const templateId = (await template.json()).id;
  try {
    expect((await page.request.post('/api/workouts', { headers, data: { templateId } })).ok()).toBeTruthy();
    await page.reload();
    const sheet = page.getByRole('dialog', { name, exact: true });
    await expect(sheet).toBeVisible();
    const weight = sheet.getByRole('spinbutton', { name: 'Barbell bench press set 1 weight', exact: true });
    const serverWeight = async () => (await (await page.request.get('/api/workouts/active')).json())?.exercises?.[0]?.sets?.[0]?.weightKg;
    const previous = await weight.inputValue();
    const stored = await serverWeight();
    for (const invalid of ['99999', '-5']) {
      await weight.fill(invalid);
      await expect(weight).toHaveAttribute('aria-invalid', 'true');
      await weight.blur();
      await expect(weight).toHaveValue(previous);
      expect(await serverWeight()).toBe(stored);
    }

    // Hold the set's save open so it is still syncing when the lifter minimizes.
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let reached!: () => void;
    const saving = new Promise<void>(resolve => { reached = resolve; });
    await page.route('**/api/workouts/*/sets/*', async route => { reached(); await held; await route.continue(); });
    await sheet.getByRole('spinbutton', { name: 'Barbell bench press set 1 weight', exact: true }).fill('50');
    await sheet.getByRole('spinbutton', { name: 'Barbell bench press set 1 weight', exact: true }).blur();
    await saving;
    await sheet.getByRole('button', { name: 'Minimize workout', exact: true }).click();
    await expect(sheet).toHaveCount(0);

    const saved = page.waitForResponse(response => /\/api\/workouts\/[^/]+\/sets\//.test(response.url()));
    release();
    await saved;
    await expect.poll(async () => (await (await page.request.get('/api/workouts/active')).json())?.exercises?.[0]?.sets?.[0]?.weightKg).toBe(50);
    // The sheet reopening after a save is a frame away; give it well over that before checking.
    await page.waitForTimeout(1000);
    await expect(sheet).toHaveCount(0);
    await page.unroute('**/api/workouts/*/sets/*');
    await page.reload();
    await expect(weight).toHaveValue('50');
    await weight.fill('');
    await weight.press('Tab');
    await expect.poll(serverWeight).toBeNull();
    await expect(weight).toHaveValue('');
  } finally {
    await clearActiveWorkout(page);
    await page.request.delete(`/api/templates/${templateId}`, { headers });
  }
});

test('build a workout, log a set against the server, and see it in history', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));

  await signIn(page);
  await clearActiveWorkout(page);

  const originUrl = new URL(page.url());
  expect(['localhost', '127.0.0.1']).toContain(originUrl.hostname);
  const headers = { 'X-Workout-Request': '1', Origin: originUrl.origin };
  const catalogResponse = await page.request.get('/api/exercises', { headers });
  expect(catalogResponse.ok(), await catalogResponse.text()).toBe(true);
  const catalog: Array<{ id: string; name: string }> = await catalogResponse.json();
  const benchExercise = catalog.find(item => item.name === 'Barbell bench press');
  expect(benchExercise).toBeDefined();
  if (!benchExercise) {
    throw new Error('Barbell bench press must be present in the catalog');
  }
  const clearPreviewResponse = await page.request.get(`/api/exercises/${benchExercise.id}/clear-preview`, { headers });
  expect(clearPreviewResponse.ok(), await clearPreviewResponse.text()).toBe(true);
  const { affectedWorkouts, affectedSets, historyRevision } = await clearPreviewResponse.json();
  const clearHistoryResponse = await page.request.post(`/api/exercises/${benchExercise.id}/clear-history`, {
    headers, data: { affectedWorkouts, affectedSets, historyRevision }
  });
  expect(clearHistoryResponse.ok(), await clearHistoryResponse.text()).toBe(true);

  await page.screenshot({ path: join(screenshotsDirectory, `${testInfo.project.name}-overview.png`), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  let primaryError: unknown = null;
  try {
    await openTab(page, 'Workouts');
    await openNewMenu(page, 'New workout');
    const editor = page.getByRole('dialog', { name: 'Build a workout' });
    const name = `E2E day ${Date.now()}`;
    await editor.getByLabel('Workout name').fill(name);
    await editor.getByRole('button', { name: 'Add exercise', exact: true }).click();
    const builderPicker = page.getByRole('dialog', { name: 'Add exercise to workout', exact: true });
    await builderPicker.getByRole('button', { name: 'Add Barbell bench press', exact: true }).click();
    // The picker stays open for more; the pick is marked in place until Done.
    await expect(builderPicker.getByRole('button', { name: 'Barbell bench press added', exact: true })).toBeDisabled();
    await builderPicker.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(builderPicker).toBeHidden();
    await editor.getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();

    // Other projects leave their own workouts behind, so start the one this test just built.
    const startBtn = page.locator('.routine-card').filter({ hasText: name }).getByRole('button', { name: 'Start workout', exact: true });
    await startBtn.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    // Start shows the plan first; starting from that preview begins the workout.
    await startBtn.click({ force: true });
    await expect(page.getByRole('dialog', { name: `Start ${name}?`, exact: true })).toHaveCount(0);
    await page.getByRole('dialog', { name, exact: true }).getByRole('button', { name: 'Start workout', exact: true }).click();
    const logger = page.getByRole('dialog', { name, exact: true });
    await expect(logger).toBeVisible();

    const logButton = page.getByRole('button', { name: 'Log Barbell bench press set 1', exact: true });
    await expect(logButton).toBeVisible();
    // Wait for the sheet's slide/lift entrance to settle before measuring 44px layout bounds, since an
    // active float32 CSS translateY during the 440ms rise yields subpixel fround(y + 44) - fround(y) < 44.
    await logger.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished.catch(() => undefined))));
    await logButton.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    const logHit = await logButton.evaluate(el => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return { ok: box.width >= 44 && box.height >= 44 && (hit === el || el.contains(hit)), viewport: { innerWidth, innerHeight, visualWidth: visualViewport?.width, visualHeight: visualViewport?.height, scrollY }, box: { x: box.x, y: box.y, width: box.width, height: box.height }, hit: hit && { tag: hit.tagName, cls: String(hit.className), text: hit.textContent?.slice(0, 80) }, parents: [...el.parentElement?.parentElement?.children ?? []].map(node => { const b = (node as HTMLElement).getBoundingClientRect(); return { tag: node.tagName, cls: String(node.className), x: b.x, y: b.y, width: b.width, height: b.height }; }) };
    });
    expect(logHit.ok, JSON.stringify(logHit)).toBe(true);

    // Suggested reps are available immediately; load and actual RPE may remain blank until recorded.
    await logButton.click();
    const logged = page.getByRole('button', { name: 'Unlog Barbell bench press set 1', exact: true });
    await expect(logged).toHaveAttribute('aria-pressed', 'true');

    // Correcting a logged set's values keeps it logged rather than silently unlogging it.
    await logger.getByRole('spinbutton', { name: 'Barbell bench press set 1 weight', exact: true }).fill('60');
    await logger.getByRole('spinbutton', { name: 'Barbell bench press set 1 reps', exact: true }).fill('8');
    await logger.getByRole('spinbutton', { name: 'Barbell bench press set 1 reps', exact: true }).click();
    const entry = page.getByRole('dialog', { name: 'Reps & RIR', exact: true });
    // The keypad is its own dialog inside the workout sheet: it is as tall as its content, never
    // stretched to the sheet behind it, and on a phone it sits on the bottom edge at full width.
    const entryBox = await entry.evaluate(element => {
      const box = element.getBoundingClientRect();
      const content = element.lastElementChild!.getBoundingClientRect();
      return { slack: box.bottom - content.bottom, bottom: box.bottom, width: box.width, viewportHeight: innerHeight, viewportWidth: innerWidth };
    });
    expect(entryBox.slack).toBeLessThan(4);
    if (entryBox.viewportWidth < 640) {
      expect(Math.abs(entryBox.bottom - entryBox.viewportHeight)).toBeLessThan(2);
      expect(entryBox.width).toBe(entryBox.viewportWidth);
    }
    // Choosing the effort saves the reps with it and closes the sheet.
    // The planned effort's chip is also announced as the target.
    await entry.getByRole('radio', { name: /^2 RIR, 2 reps in reserve(, target)?$/ }).click();
    await expect(entry).toBeHidden();
    await expect(logger.getByRole('spinbutton', { name: 'Barbell bench press set 1 reps', exact: true })).not.toBeFocused();
    await expect(logged).toHaveAttribute('aria-pressed', 'true');
    // A completed set has to read as finished, not just change a label.
    await expect(logger.locator('.workout-set-row.done')).toHaveCount(1);
    await expect(logged).toHaveClass(/checked/);
    // The completed tick is a solid accent disc with an on-accent mark, inside the softer row fill.
    await expect.poll(() => logged.evaluate(el => getComputedStyle(el).backgroundColor), { timeout: 5000 }).toBe(await accentColor(page));
    await expect(logged).not.toHaveCSS('color', await accentColor(page));
    // The logged set has to reach the server: nothing is kept on the device to fall back on.
    await expect.poll(() => doneSetsOnServer(page), { timeout: 20000 }).toBe(1);
    await page.screenshot({ path: join(screenshotsDirectory, `${testInfo.project.name}-logger.png`), fullPage: true });
    expect(await logger.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

    // Logging a set starts the rest, and the clock counts down rather than sitting still.
    const clock = logger.locator('.rest-clock');
    await expect(clock).toContainText('rest');
    const started = await restSeconds(clock);
    expect(started).toBeGreaterThan(60);
    await expect.poll(() => restSeconds(clock), { timeout: 8000 }).toBeLessThan(started);

    // The set came back from the server, not from this device: a reload proves it.
    await page.reload();
    // Recovery opens the saved active workout directly after launch.
    const activeLogger = page.getByRole('dialog', { name, exact: true });
    await expect(activeLogger).toBeVisible();
    await expect(page.getByRole('spinbutton', { name: 'Barbell bench press set 1 weight', exact: true })).toHaveValue('60');

    // The rest is a deadline, not a count held in memory, so a reload finds it already lower
    // rather than restarting it or losing it.
    const resumed = await restSeconds(page.locator('.rest-clock'));
    expect(resumed).toBeLessThan(started);
    expect(resumed).toBeGreaterThan(0);

    // Removing a set can be undone, and the same set comes back where it was.
    const weights = activeLogger.getByRole('spinbutton', { name: /^Barbell bench press set \d+ weight$/ });
    const setCount = await weights.count();
    expect(setCount).toBeGreaterThan(1);
    const secondWeight = activeLogger.getByRole('spinbutton', { name: 'Barbell bench press set 2 weight', exact: true });
    await secondWeight.fill('55');
    if ((page.viewportSize()?.width ?? 1440) < 640) {
      // Phones keep each set on one line and hide Delete until the row is swiped sideways.
      // Wait for the recovered sheet's rise entrance before measuring so coordinates do not drift into the row gap.
      await activeLogger.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished.catch(() => undefined))));
      const surface = activeLogger.locator('.workout-set-swipe .swipeable-row-surface').nth(1);
      const box = (await surface.boundingBox())!;
      expect(box.height).toBeLessThan(64);
      await page.mouse.move(box.x + 70, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x - 60, box.y + box.height / 2, { steps: 8 });
      await page.mouse.up();
    }
    const addSet = activeLogger.getByRole('button', { name: 'Add set', exact: true });
    const removeSecond = activeLogger.getByRole('button', { name: 'Remove Barbell bench press set 2', exact: true });
    // Scrolled first, so the click cannot scroll the page between the two measurements.
    await removeSecond.scrollIntoViewIfNeeded();
    const addSetBefore = (await addSet.boundingBox())!.y;
    await removeSecond.click();
    await expect(weights).toHaveCount(setCount - 1);
    expect(Math.abs((await addSet.boundingBox())!.y - addSetBefore)).toBeLessThan(1.5);
    // The removed set holds its row's place, so the rows below it do not move while Undo is offered.
    const placeholder = activeLogger.locator('.workout-set-removed');
    await expect(placeholder.getByRole('status')).toHaveText('Set 2 removed.');
    await activeLogger.getByRole('button', { name: 'Undo removing set 2', exact: true }).click();
    await expect(weights).toHaveCount(setCount);
    await expect(secondWeight).toHaveValue('55');

    // Finishing early lives in the options menu; the footer's own Finish only appears once every set is logged.
    await activeLogger.getByRole('button', { name: 'Minimize workout', exact: true }).click();
    await openTab(page, 'Overview');
    const today = new Date().toDateString();
    await expect(page.getByRole('button', { name: `${today}, workout in progress, today`, exact: true })).toBeVisible();
    await expect(page.locator('.dashboard-quick-start')).toHaveCount(0);
    await page.getByRole('button', { name: `Resume ${name}`, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Finish workout', exact: true })).toHaveCount(0);
    await activeLogger.getByRole('button', { name: 'Workout options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Finish workout', exact: true }).click();
    await page.getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(page.getByText('Workout complete', { exact: true })).toBeVisible();
    await expect(page.getByText('60 kg × 8', { exact: true })).toBeVisible();
    await expect(page.getByText(/(?:RPE 8|2 RIR)/, { exact: true })).toBeVisible();
    await page.getByRole('dialog').filter({ hasText: 'Workout complete' }).getByRole('button', { name: 'Close dialog', exact: true }).click();

    await openTab(page, 'Overview');
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await expect(page.getByRole('button', { name: `${today}, workout completed, today`, exact: true })).toBeVisible();
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
    const progressStats = page.locator('.progress-stats');
    const recentHeading = page.getByRole('heading', { name: 'Recent workouts', exact: true });
    expect(await progressStats.evaluate((stats, heading) => Boolean(stats.compareDocumentPosition(heading as Node) & Node.DOCUMENT_POSITION_FOLLOWING), await recentHeading.elementHandle())).toBe(true);
    // The week's totals live inside the calendar card rather than in a card of their own.
    await expect(page.getByRole('region', { name: 'Training calendar' }).locator('.progress-stats')).toHaveCount(1);
    const progressHeadings = await page.locator('main h2').allTextContents();
    expect(progressHeadings).not.toContain('Personal bests');
    expect(progressHeadings).toContain('Recent workouts');

    await openTab(page, 'Muscles');
    await expect(page.getByRole('heading', { name: 'Muscle coverage', exact: true })).toBeVisible();
    const rangeSelect = page.getByRole('button', { name: 'Muscle coverage period', exact: true });
    await expect(rangeSelect).toContainText('Last week');
    await expect(page.getByRole('img', { name: /front/i })).toBeVisible();
    await expect(page.getByRole('img', { name: /back/i })).toBeVisible();

    // Selecting a muscle reads it out in a slot that is always there, so the figure cannot move out
    // from under the pointer that is picking it.
    const figure = page.getByRole('img', { name: /front/i });
    const figureBefore = await figure.boundingBox();
    const detail = page.locator('.body-map-detail');
    await tapMuscleRegion(page, 'Chest');
    await expect(detail).toContainText('Chest');
    expect(await figure.boundingBox()).toEqual(figureBefore);

    // Shade depth is relative: a trained muscle is deeper than one with no sets.
    const shadeOf = (muscle: string) => page.locator(`.muscle-region[data-muscle="${muscle}"]`).first()
      .evaluate(element => Number.parseFloat(getComputedStyle(element).getPropertyValue('--muscle-shade')));
    expect(await shadeOf('Chest')).toBeGreaterThan(await shadeOf('Calves'));

    const longerRange = page.waitForResponse(response => response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/progress/muscles'
      && new URL(response.url()).searchParams.get('range') === '3m');
    await rangeSelect.click();
    await page.getByRole('listbox', { name: 'Muscle coverage period', exact: true })
      .getByRole('option', { name: 'Last 3 months', exact: true }).click();
    expect((await longerRange).ok()).toBe(true);
    const chest = page.locator('.muscle-region[data-muscle="Chest"]').first();
    await expect(chest).toBeVisible();
    await expect(detail.locator('.body-map-detail-sets')).toBeVisible();
    await expect(detail.locator('.body-map-detail-sets')).not.toContainText(/\b0(?:\.0)? sets/);

    const chestBreakdown = page.getByRole('button', { name: /^Chest, .*contributing lifts$/ });
    await page.reload();
    await expect(chestBreakdown.locator('svg')).toBeVisible();
    if (await chestBreakdown.getAttribute('aria-expanded') !== 'true') await chestBreakdown.click();
    await page.locator('.muscle-breakdown-panel').screenshot({ animations: 'disabled', style: '.topbar, .bottom-nav { visibility: hidden !important; }',
      path: join(screenshotsDirectory, `${testInfo.project.name}-muscle-breakdown.png`) });
    // The catalog the lift opens from may come from the device read cache at the version launch
    // confirmed, so no catalog request is required here; the detail dialog is the contract.
    await page.getByLabel('Chest contributing lifts', { exact: true }).getByRole('button', { name: /Barbell bench press/i }).click();
    const exerciseDetail = page.getByRole('dialog', { name: 'Barbell bench press', exact: true });
    await expect(exerciseDetail.getByRole('group', { name: 'Exercise detail view' })).toBeVisible();
    await exerciseDetail.getByRole('button', { name: 'History', exact: true }).click();
    await expect(exerciseDetail.locator('.exercise-history-date').first()).toBeVisible();
    await expect(exerciseDetail.getByText('60 kg × 8', { exact: true })).toBeVisible();
    for (const theme of ['dark', 'light']) {
      await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
      await page.screenshot({ path: join(screenshotsDirectory, testInfo.project.name + '-exercise-history-' + theme + '.png') });
    }
    await exerciseDetail.getByRole('button', { name: 'Close dialog', exact: true }).click();

    // Starting the same plan again has to carry the last session forward: 8 reps at RPE 8 against
    // a target of 8-12 leaves effort in the tank, so the app asks for one more rep at the same
    // load and says so in words rather than silently changing a number.
    await openTab(page, 'Workouts');
    await expect(page.getByRole('heading', { name: 'Workouts', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Resume / })).toBeHidden();
    const againCard = page.locator('.routine-card').filter({ hasText: name });
    const againStartBtn = againCard.getByRole('button', { name: 'Start workout', exact: true });
    await againStartBtn.evaluate(el => {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      return Promise.all(document.getAnimations().map(a => a.finished));
    });
    await againStartBtn.click({ force: true });
    await page.getByRole('dialog', { name, exact: true }).getByRole('button', { name: 'Start workout', exact: true }).click();
    const again = page.getByRole('dialog', { name, exact: true });
    // The target column shows the progression target the inputs are filled with, at the plan's
    // effort; last time's sets live in the targets modal, so there is no separate past-sets list.
    await expect(again.getByRole('region', { name: 'Past sets for Barbell bench press' })).toHaveCount(0);
    await expect(again.locator('.workout-set-row').first().locator('.target-text')).toHaveText('9 · 2 RIR');
    await expect(again.getByRole('textbox', { name: 'Exercise notes', exact: true })).toBeVisible();
    await expect(again.locator('.suggestion-text').first()).toHaveText('60 kg');
    await expect(again.getByRole('spinbutton', { name: 'Barbell bench press set 1 weight', exact: true })).toHaveValue('60');
    await expect(again.getByRole('spinbutton', { name: 'Barbell bench press set 1 reps', exact: true })).toHaveValue('9');
    await again.getByRole('button', { name: 'Targets', exact: true }).click();
    const targets = page.getByRole('dialog', { name: /Barbell bench press targets/i });
    await expect(targets.getByText(/60 kg × 8/).first()).toBeVisible();
    await targets.getByRole('button', { name: 'Close dialog', exact: true }).click();
    // Discard lives in the workout's options menu, away from the thumb zone's primary actions.
    await again.getByRole('button', { name: 'Workout options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Discard workout', exact: true }).click();
    await page.getByRole('button', { name: 'Discard workout', exact: true }).click();
    await expect(again).toBeHidden();
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    try {
      await clearActiveWorkout(page);
    } catch (cleanupError) {
      if (primaryError) {
        throw new AggregateError(
          [primaryError, cleanupError],
          `Test assertion failed and cleanup also failed: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`
        );
      }
      throw cleanupError;
    }
  }

  expect(errors).toEqual([]);
});

/// An import rewrites the programs and the days a session starts from, so it may not begin while a
/// workout is open. The server's own refusal is covered by the API regression tests; what matters
/// here is that the app does not offer an action the server would reject.
test('importing is refused while a workout is in progress', async ({ page }) => {
  await signIn(page);
  await clearActiveWorkout(page);
  await openTab(page, 'Workouts');

  // An empty ad-hoc session is enough: what matters here is only that one is open.
  await page.evaluate(async () => {
    const headers = { 'X-Workout-Request': '1', 'content-type': 'application/json' };
    const started = await fetch('/api/workouts', {
      method: 'POST', headers, body: JSON.stringify({ templateId: null, name: 'E2E gate' })
    });
    if (!started.ok) throw new Error(`Could not start the E2E workout: ${await started.text()}`);
  });
  await page.reload();
  // An open workout takes over the screen on load; the import rule applies behind it.
  await page.getByRole('button', { name: 'Minimize workout', exact: true }).click();
  await openTab(page, 'Workouts');

  await page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true }).first().click();
  // Import stays offered and says why it cannot open yet, rather than a standing note on the page.
  await page.getByRole('menuitem', { name: 'Import a program', exact: true }).click();
  await expect(page.getByText('Finish or discard the active workout before importing a program.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Workouts', exact: true })).toBeVisible();

  await clearActiveWorkout(page);
});

test.describe('empty workout lifecycle', () => {
test.afterEach(async ({ page }) => {
  await clearActiveWorkout(page);
});

test('an empty workout is started without a plan and built as it goes', async ({ page }) => {
  await signIn(page);
  await clearActiveWorkout(page);
  await openTab(page, 'Workouts');

  await page.getByRole('button', { name: 'Empty workout', exact: true }).click();
  const logger = page.getByRole('dialog', { name: /^(Morning|Afternoon|Evening|Night) workout$/ });
  await expect(logger).toBeVisible();
  await expect(logger.getByRole('heading', { name: 'No exercises in this workout', exact: true })).toBeVisible();
  const opened = await (await page.request.get('/api/workouts/active')).json();
  expect(opened.templateId).toBeNull();
  expect(opened.exercises).toEqual([]);

  await page.reload();
  await expect(logger.getByRole('heading', { name: 'No exercises in this workout', exact: true })).toBeVisible();

  await logger.locator('.workout-body').getByRole('button', { name: 'Add an exercise', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add an exercise', exact: true });
  await picker.getByRole('textbox', { name: 'Search exercises' }).fill('bench');
  await picker.getByRole('button', { name: 'Add Barbell bench press', exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(logger.getByRole('heading', { name: 'Barbell bench press', exact: true })).toBeVisible();
  await logger.getByRole('button', { name: 'Edit rest timer for Barbell bench press' }).click();
  const restDialog = page.getByRole('dialog', { name: 'Barbell bench press rest timer' });
  await restDialog.getByRole('button', { name: 'Rest duration' }).click();
  await page.getByRole('option', { name: '2m', exact: true }).click();
  await restDialog.getByRole('button', { name: 'Done', exact: true }).click();

  // A second set, then a load and reps typed into each one.
  await logger.getByRole('button', { name: 'Add set', exact: true }).click();
  await logger.getByRole('spinbutton', { name: 'Barbell bench press set 1 weight', exact: true }).fill('60');
  await logger.getByRole('spinbutton', { name: 'Barbell bench press set 1 reps', exact: true }).fill('8');
  await expect(logger.getByRole('spinbutton', { name: 'Barbell bench press set 2 weight', exact: true })).toHaveValue('');
  await expect(logger.getByRole('spinbutton', { name: 'Barbell bench press set 2 reps', exact: true })).toHaveValue('');
  await logger.getByRole('spinbutton', { name: 'Barbell bench press set 2 weight', exact: true }).fill('62.5');
  await logger.getByRole('spinbutton', { name: 'Barbell bench press set 2 reps', exact: true }).fill('6');
  await logger.getByRole('button', { name: 'Log Barbell bench press set 1', exact: true }).click();
  await expect(logger.getByRole('button', { name: 'Unlog Barbell bench press set 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await logger.getByRole('button', { name: 'Finish workout', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Save this workout?' });
  await expect(confirmation.getByText('1 unlogged set will be left out.', { exact: false })).toBeVisible();
  await expect(confirmation.getByText('Update future workouts?')).toHaveCount(0);
  await confirmation.getByRole('button', { name: 'Keep training' }).click();

  const serverSets = async () => {
    const active = await (await page.request.get('/api/workouts/active')).json();
    return active?.exercises?.[0]?.sets?.map((set: { weightKg: number | null; reps: number | null; done: boolean }) => [set.weightKg, set.reps, set.done]);
  };
  await expect.poll(serverSets, { timeout: 20000 }).toEqual([[60, 8, true], [62.5, 6, false]]);

  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const logRemotely = async () => {
    const active = await (await page.request.get('/api/workouts/active')).json();
    expect(active.id).toBe(opened.id);
    expect(active.exercises[0].restSeconds).toBe(120);
    return page.request.patch(`/api/workouts/${active.id}/sets/${active.exercises[0].sets[1].id}`, {
      headers, data: { revision: active.revision, mutationId: crypto.randomUUID(), weightKg: 62.5, reps: 6, done: true }
    });
  };
  let remote = await logRemotely();
  // The phone may still save an automatic rest after the sets already match.
  if (remote.status() === 409) remote = await logRemotely();
  expect(remote.ok(), await remote.text()).toBeTruthy();
  await expect(logger.getByRole('button', { name: 'Unlog Barbell bench press set 2', exact: true })).toBeVisible();

  await expect.poll(async () => {
    const active = await (await page.request.get('/api/workouts/active')).json();
    expect(active.id).toBe(opened.id);
    const finished = await page.request.post(`/api/workouts/${opened.id}/finish`, {
      headers, data: { revision: active.revision, mutationId: crypto.randomUUID(), finishedAt: new Date().toISOString() }
    });
    if (finished.status() === 409) return false;
    expect(finished.ok(), await finished.text()).toBeTruthy();
    return true;
  }).toBe(true);
  await expect(page.getByText('Workout saved.')).toBeVisible();
  expect((await page.request.delete(`/api/workouts/${opened.id}`, { headers })).ok()).toBeTruthy();
});
});

test('offline and server failures are reported instead of faked', async ({ page, context }) => {
  await signIn(page);
  expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).active))).toBe(true);

  await context.setOffline(true);
  await page.reload();
  // The shell loads from the precache and keeps the launch summary on screen so Start stays usable,
  // but it says plainly that it is offline rather than presenting the summary as live data.
  await expect(page.getByRole('status').filter({ hasText: /^Offline\. / })).toBeVisible({ timeout: 30000 });
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  const localEntries = await page.evaluate(() => Object.entries(localStorage));
  expect(localEntries.map(([key]) => key).filter(key => key !== 'workout-prepared-next-v1').sort())
    .toEqual(['workout-launch-snapshot', 'workout-signed-in', 'workout-theme', 'workout.push-device.v1']);
  // The prepared next workout is one planned session for offline start, never history.
  const prepared = localEntries.find(([key]) => key === 'workout-prepared-next-v1');
  if (prepared) expect(Object.keys(JSON.parse(prepared[1])).sort()).toEqual(['accountId', 'key', 'savedAt', 'session', 'startBy']);
  expect(localEntries.find(([key]) => key === 'workout-theme')?.[1]).toMatch(/^(dark|light)$/);
  // The cold-start hint is a bare flag that picks the first frame; it carries no account data.
  expect(localEntries.find(([key]) => key === 'workout-signed-in')?.[1]).toBe('1');
  // The launch summary bridges a cold start only; it never carries a session or import drafts.
  const launch = JSON.parse(localEntries.find(([key]) => key === 'workout-launch-snapshot')![1]) as { shell: Record<string, unknown> };
  expect(launch.shell.activeWorkout).toBeNull();
  expect(launch.shell.imports).toEqual([]);
  expect(launch.shell).not.toHaveProperty('history');
  expect(localEntries.find(([key]) => key === 'workout.push-device.v1')?.[1]).toMatch(/^[a-f0-9-]{36}$/i);

  await context.setOffline(false);
  // Returning online retries the launch read automatically and the offline notice goes.
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('status').filter({ hasText: /^Offline\. / })).toHaveCount(0, { timeout: 30000 });
});

test('the API is never answered from the app shell and requires a session', async ({ page, request }) => {
  const bootstrap = await request.get('/api/bootstrap', { headers: { Cookie: '' } });
  expect([401, 403]).toContain(bootstrap.status());
  expect(bootstrap.headers()['content-type'] ?? '').not.toContain('text/html');

  const missingAsset = await request.get('/assets/not-a-real-file.js');
  expect(missingAsset.status()).toBe(404);

  await signIn(page);
  const responseCheck = await page.evaluate(async () => {
    const response = await fetch('/api/history', { headers: { 'X-Workout-Request': '1' } });
    return { status: response.status, cache: response.headers.get('cache-control') };
  });
  expect(responseCheck.status).toBe(200);
  expect(responseCheck.cache).toContain('no-store');
});

test('overview calendar opens matching completed and active sessions and leaves empty days idle', async ({ page }) => {
  const today = new Date();
  const localDay = (date: Date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const emptyDay = Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(monday);
    date.setDate(date.getDate() + offset);
    return date;
  }).find(date => localDay(date) !== localDay(today) && localDay(date) !== localDay(yesterday))!;
  const completedId = '00000000-0000-4000-8000-000000000041';
  const activeId = '00000000-0000-4000-8000-000000000042';
  const activity = [
    { id: completedId, name: 'Evening Bench & Arms', status: 'completed', date: localDay(today) },
    { id: activeId, name: 'Late Night Squats', status: 'in_progress', date: localDay(yesterday) }
  ];
  await page.route('**/api/workouts/activity?*', route => route.fulfill({ json: activity }));
  for (const item of activity) {
    await page.route('**/api/workouts/' + item.id, route => route.fulfill({ json: {
      id: item.id, name: item.name, active: item.status === 'in_progress', revision: 1,
      startedAt: item.date + 'T08:00:00.000Z', finishedAt: item.status === 'completed' ? item.date + 'T09:00:00.000Z' : null,
      pausedAt: null, pausedSeconds: 0, exercises: [], note: '', volumeKg: null, completedSets: 0, warmupSets: 0
    } }));
  }
  await signIn(page);
  const calendar = page.getByRole('region', { name: 'Training calendar' });
  await expect(calendar.getByRole('region', { name: 'Training statistics' }).locator('.stat-card-value').first()).toHaveText('1');
  // Reveal the whole week above the fixed phone dock.
  const weekRow = calendar.locator('.calendar-week-row');
  await weekRow.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'nearest' }));
  const todayButton = page.getByRole('button', { name: today.toDateString() + ', workout completed, today', exact: true });
  await expect(todayButton).toHaveClass(/day-completed/);
  await todayButton.click();
  const completed = page.getByRole('dialog', { name: 'Evening Bench & Arms', exact: true });
  await expect(completed).toBeVisible();
  await expect(completed.getByText('Completed workout', { exact: true })).toBeVisible();
  const stats = completed.locator('.session-summary-stats dl > div');
  await expect(stats).toHaveCount(3);
  const [durationTile, setsTile, volumeTile] = await Promise.all((await stats.all()).map(tile => tile.boundingBox()));
  expect(volumeTile?.y).toBe(setsTile?.y);
  expect(volumeTile?.width).toBeCloseTo(durationTile!.width, 0);
  await completed.getByRole('button', { name: 'Close dialog', exact: true }).click();
  if (today.getDay() === 1) await calendar.getByRole('button', { name: 'Previous week', exact: true }).click();
  const yesterdayButton = page.getByRole('button', { name: yesterday.toDateString() + ', workout in progress', exact: true });
  await expect(yesterdayButton).toHaveClass(/day-in_progress/);
  await yesterdayButton.click();
  const active = page.getByRole('dialog', { name: 'Late Night Squats', exact: true });
  await expect(active).toBeVisible();
  await expect(active.getByText('Workout in progress', { exact: true })).toBeVisible();
  await active.getByRole('button', { name: 'Close dialog', exact: true }).click();
  if (today.getDay() === 1) {
    // Restoring focus after the phone sheet closes can already recenter the current week.
    const returnToWeek = page.getByRole('button', { name: 'Return to this week', exact: true });
    if (await returnToWeek.isVisible()) await returnToWeek.click();
    await expect(calendar.locator('.calendar-range-relative')).toContainText('This week');
  }
  const empty = page.getByRole('button', { name: emptyDay.toDateString() + ', no workout recorded', exact: true });
  await expect(empty).toHaveClass(/day-rest/);
  await empty.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('overview completion follows the active program week rather than calendar activity or skipped days', async ({ page }, info) => {
  await page.route('**/api/bootstrap/launch', async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.activeWorkout = null;
    json.nextWorkout = null;
    json.activeProgram = {
      id: 'completion-program', name: 'Ten-day training cycle', active: true, revision: 1,
      weeks: 3, sourceImportId: null, days: [], completedTemplateIds: ['old-attempt'], nextTemplateId: null,
      progress: {
        runId: 'run', currentWeek: 2, currentAttempt: 2, passedDays: 4, totalDays: 5,
        days: [
          { templateId: 'a', status: 'completed', isRestDay: false, position: 0 },
          { templateId: 'b', status: 'completed', isRestDay: false, position: 1 },
          { templateId: 'c', status: 'skipped', isRestDay: false, position: 2 },
          { templateId: 'd', status: 'pending', isRestDay: false, position: 3 },
          { templateId: 'rest', status: 'rest_passed', isRestDay: true, position: 4 }
        ]
      }
    };
    await route.fulfill({ response, json });
  });
  await signIn(page);
  // One pip per planned workout: a skipped day is shown without counting as done.
  const pips = page.getByRole('img', { name: '2 of 4 workouts completed and 1 skipped in program week 2', exact: true });
  await expect(pips).toBeVisible();
  await expect(pips.locator('i')).toHaveCount(4);
  await expect(pips.locator('.done')).toHaveCount(2);
  await expect(pips.locator('.skipped')).toHaveCount(1);
  await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, `overview-program-week-${info.project.name}.png`) });
  await page.getByRole('region', { name: 'Training calendar' }).getByRole('button', { name: 'Previous week', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Return to this week' })).toBeEnabled();
  await expect(pips).toBeVisible();
});

test('create a custom multi-block program and cap each week at fourteen scheduled days', async ({ page }) => {
  await signIn(page);
  await clearActiveWorkout(page);
  await openTab(page, 'Workouts');
  const name = `Custom E2E ${Date.now()}`;

  try {
    await openNewMenu(page, 'New program');
    await expect(page.getByRole('heading', { name: 'Build a program', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create program', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accept and create program', exact: true })).toHaveCount(0);
    await page.getByLabel('Program name').fill(name);

    const turnNewDayIntoRest = async (week: number) => {
      await page.getByRole('tab', { name: `Week ${week}`, exact: true }).click();
      const entry = page.locator('.program-day-entry').filter({ hasText: 'New day' });
      await page.getByRole('button', { name: 'Add rest day', exact: true }).click();
      await entry.getByRole('button', { name: 'Actions for New day', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Delete day', exact: true }).click();
      const confirm = page.getByRole('dialog', { name: 'Delete this day?', exact: true });
      await confirm.getByRole('button', { name: 'Delete day', exact: true }).click();
      await expect(page.getByRole('tabpanel', { name: `Week ${week}` }).locator('.rest-badge')).toBeVisible();
    };

    await page.getByRole('button', { name: 'Add block', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Block 2', exact: true })).toBeVisible();
    await turnNewDayIntoRest(2);
    await page.getByRole('button', { name: 'Add week', exact: true }).click();
    const addWeek = page.getByRole('dialog', { name: 'Add a week', exact: true });
    await addWeek.getByRole('button', { name: /Start empty/ }).click();
    await turnNewDayIntoRest(3);

    // A week is removed from its own chip, so the week strip carries the structural action.
    await page.getByRole('button', { name: 'Add week', exact: true }).click();
    await addWeek.getByRole('button', { name: /Start empty/ }).click();
    await expect(page.getByRole('tab', { name: 'Week 4', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Actions for week 4', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete week 4', exact: true }).click();
    const deleteWeek = page.getByRole('dialog', { name: 'Delete Week 4?', exact: true });
    await deleteWeek.getByRole('button', { name: 'Delete week', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Week 4', exact: true })).toHaveCount(0);

    await page.getByRole('tab', { name: 'Block 1', exact: true }).click();
    for (let index = 0; index < 13; index++) {
      await page.getByRole('button', { name: 'Add rest day', exact: true }).click();
    }
    await expect(page.getByText('14 days', { exact: true })).toHaveCount(0);
    await expect(page.locator('.program-day-entry')).toHaveCount(14);
    await expect(page.getByRole('button', { name: 'Add rest day', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Add workout day', exact: true })).toBeDisabled();

    // Days are sorted by dragging the grip, and the same move is available from the keyboard.
    const entries = page.locator('.program-day-entry');
    const firstDayName = 'Day 1';
    await expect(entries.first().getByRole('button', { name: firstDayName, exact: true })).toBeVisible();
    const grip = entries.first().getByRole('button', { name: /^Reorder Day 1/ });
    await grip.evaluate(element => {
      const entry = element.closest('[data-day-index]');
      const next = entry?.nextElementSibling;
      if (!entry || !(next instanceof HTMLElement)) throw new Error('The week needs a second day to drag onto.');
      entry.scrollIntoView({ block: 'center' });
      const box = element.getBoundingClientRect();
      const nextBox = next.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const dropY = nextBox.top + nextBox.height * 0.75;
      if (!next.contains(document.elementFromPoint(x, dropY))) throw new Error('The drop point must land on the next day row.');
      const send = (type: string, clientY: number) => element.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerId: 31, pointerType: 'touch', isPrimary: true,
        buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY
      }));
      send('pointerdown', box.top + box.height / 2);
      send('pointermove', box.top + box.height / 2 + 20);
      send('pointermove', dropY);
      send('pointerup', dropY);
    });
    await expect(entries.nth(1).getByRole('button', { name: firstDayName, exact: true })).toBeVisible();
    await entries.nth(1).getByRole('button', { name: /^Reorder Day 1/ }).press('ArrowUp');
    await expect(entries.first().getByRole('button', { name: firstDayName, exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Day 1', exact: true }).click();
    await page.getByRole('button', { name: 'Library exercise for New exercise', exact: true }).click();
    const picker = page.getByRole('dialog', { name: /Choose (?:a library )?exercise for New exercise/ });
    await picker.getByRole('button', { name: 'Map Barbell bench press', exact: true }).click();
    await expect(picker).toBeHidden();
    // The pick is held until saved, so the day stays unmapped as far as the program is concerned.
    await expect(page.locator('.day-detail-modal').getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();
    await saveExerciseChanges(page, page.locator('.day-detail-modal'));
    await expect(page.locator('.day-detail-modal').getByRole('button', { name: 'Save changes', exact: true })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Library exercise for Barbell bench press', exact: true })).toBeVisible();
    await page.locator('.day-detail-modal').getByRole('button', { name: 'Close dialog', exact: true }).click();

    await page.getByRole('button', { name: 'Create program', exact: true }).click();
    const createdCard = page.locator('.library-program-card').filter({ hasText: name });
    await expect(createdCard).toBeVisible({ timeout: 30000 });
    await expect(createdCard.getByText(/3 weeks · \d+ workout days?/)).toBeVisible();
    await createdCard.getByRole('button', { name: `Expand ${name}`, exact: true }).click();
    await createdCard.locator('.draft-day:not(.rest-day) .draft-day-summary').first().click();
    const createdDayModal = page.locator('.day-detail-modal');
    await expect(createdDayModal.locator('.program-muscle-preview')).toBeVisible();
    await expect(createdDayModal.locator('.program-muscle-tile').filter({ hasText: 'Chest' })).toBeVisible();
    await createdDayModal.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(createdCard.locator('.rest-day .program-muscle-preview')).toHaveCount(0);
    await createdCard.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete program', exact: true }).click();
    await page.getByRole('dialog', { name: `Delete ${name}?` }).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(createdCard).toHaveCount(0);
  } finally {
    // Keep this shared test account clean even if an earlier assertion fails.
    await page.evaluate(async programName => {
      const headers = { 'X-Workout-Request': '1' };
      const bootstrap = await fetch('/api/bootstrap', { headers, cache: 'no-store' });
      if (bootstrap.ok) {
        const data = await bootstrap.json();
        for (const program of data.programs.filter((item: { name: string }) => item.name === programName)) {
          await fetch(`/api/programs/${program.id}`, { method: 'DELETE', headers });
        }
      }
    }, name).catch(() => {});
  }
});

test('the exercise library starts with the exercises being trained, latest first', async ({ page }) => {
  // The test database holds only a few movements, so the library is filled up to eight with copies. Both reads
  // are answered this way from the start, since the app keeps what it read and would not ask again.
  const seeded = await (await page.request.get('/api/exercises')).json() as { id: string; slug: string; name: string }[];
  const catalog = Array.from({ length: 8 }, (_, index) => ({ ...seeded[index % seeded.length], id: crypto.randomUUID(), slug: `trained-${index + 1}`, name: `Trained movement ${index + 1}`, aliases: [] }));
  await page.route('**/api/exercises', route => route.fulfill({ json: catalog }));
  // The first exercise is the oldest; the last trained one must lead the list.
  await page.route('**/api/exercises/last-performed', route => route.fulfill({ json: catalog.map((exercise, index) => ({
    exerciseId: exercise.id, finishedAt: `2026-10-${String(index + 1).padStart(2, '0')}T10:00:00Z`, weightKg: null, reps: 8, durationSeconds: null })) }));
  await signIn(page);
  await openTab(page, 'Exercises');
  const cards = page.getByRole('region', { name: 'Exercises you train', exact: true }).locator('.exercise-card');
  await expect(cards).toHaveCount(6);
  await expect(cards.first()).toContainText(catalog[7].name);
  await expect(cards.first().locator('.exercise-card-last')).toContainText('Last: 8 reps · Oct 8');
  await page.getByRole('button', { name: 'Show all 8', exact: true }).click();
  await expect(cards).toHaveCount(8);
  await expect(cards.last()).toContainText(catalog[0].name);
  // Each exercise is listed once: the catalog below holds only the rest.
  await expect(page.locator('.exercise-card').filter({ has: page.getByRole('heading', { name: catalog[7].name, exact: true }) })).toHaveCount(1);
  // A search looks through everything, so the personal list steps aside.
  await page.getByRole('textbox', { name: 'Search exercises', exact: true }).fill(catalog[7].name);
  await expect(page.locator('.exercise-trained')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a saved workout edits in the program day layout, with every control on its own line', async ({ page }) => {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const catalog = await (await page.request.get('/api/exercises')).json() as { id: string; name: string }[];
  const name = `Editor layout ${Date.now()}`;
  const sets = [1, 2].map(() => ({ repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90 }));
  const created = await page.request.post('/api/templates', { headers, data: { name, focus: 'Push', exercises: [
    { exerciseId: catalog[0].id, sourceName: catalog[0].name, sets, restSeconds: 90 },
    { exerciseId: catalog[1].id, sourceName: catalog[1].name, sets, restSeconds: 90, sequenceGroup: 'A1' },
    { exerciseId: catalog[2].id, sourceName: catalog[2].name, sets, restSeconds: 90, sequenceGroup: 'A2' }] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const templateId = (await created.json()).id as string;
  const box = async (locator: Locator) => (await locator.boundingBox())!;
  const middle = (rect: { y: number; height: number }) => rect.y + rect.height / 2;
  try {
    await page.goto('/workouts');
    const card = page.locator('.routine-card').filter({ hasText: name });
    await card.scrollIntoViewIfNeeded();
    // The menu shares the title's line and Start closes the card on its trailing edge.
    const [frame, title, menu, start, plan] = [await box(card), await box(card.getByRole('heading', { name, exact: true })),
      await box(card.getByRole('button', { name: `Actions for ${name}`, exact: true })), await box(card.getByRole('button', { name: 'Start workout', exact: true })),
      await box(card.locator('.routine-card-exercises'))];
    expect(menu.y, 'the menu is beside the title').toBeLessThan(title.y + title.height);
    expect(start.y, 'Start sits under the exercises').toBeGreaterThanOrEqual(plan.y + plan.height);
    expect(Math.abs(start.x + start.width - (plan.x + plan.width)), 'Start ends where the rows do').toBeLessThanOrEqual(1);
    expect(menu.x + menu.width).toBeLessThanOrEqual(frame.x + frame.width);
    const width = page.viewportSize()!.width;
    // The page's scroll handle owns the last 44 px of a narrow screen while it shows.
    if (width < 1024) expect(menu.x + menu.width / 2, 'the menu is clear of the scroll handle').toBeLessThan(width - 44);
    // The old label for a workout's emphasis is neither shown nor asked for.
    await expect(card.getByText('Push', { exact: true })).toHaveCount(0);

    await card.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Edit workout', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit workout', exact: true });
    await expect(editor.locator('.exercise-fold')).toHaveCount(3);
    await expect(editor.getByText('Focus', { exact: true })).toHaveCount(0);
    await editor.locator('.exercise-fold').nth(1).click();
    await expect(editor.locator('.exercise-fold').nth(1)).toHaveAttribute('aria-expanded', 'true');
    for (const size of width < 640 ? [width, 320] : [width]) {
      await page.setViewportSize({ width: size, height: page.viewportSize()!.height });
      const rows = editor.locator('.iex-set-row').filter({ visible: true });
      await expect(rows).toHaveCount(2);
      const lefts: number[] = [];
      for (const row of await rows.all()) {
        await row.scrollIntoViewIfNeeded();
        const reps = row.getByRole('spinbutton');
        await expect(reps).toHaveCount(2);
        for (const input of await reps.all()) expect((await box(input)).width, `reps can be read at ${size}px`).toBeGreaterThanOrEqual(44);
        lefts.push((await box(reps.first())).x);
        const remove = row.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " import-set ")][1]')
          .locator('.import-set-remove').filter({ visible: true });
        // A phone removes a set with a swipe; wider rows show the button, centred on the row.
        if (size >= 640) expect(Math.abs(middle(await box(remove)) - middle(await box(reps.first()))), 'Remove lines up with its set').toBeLessThanOrEqual(1);
      }
      expect(Math.abs(lefts[0] - lefts[1])).toBeLessThanOrEqual(1);
      expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1), `nothing overflows at ${size}px`).toBeTruthy();
    }

    // Closing with changes asks first; keeping them and saving leaves the hidden label as it was.
    await editor.getByLabel('Workout name').fill(`${name} edited`);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await editor.getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(page.getByRole('heading', { name: `${name} edited`, exact: true })).toBeVisible();
    const boot = await (await page.request.get('/api/bootstrap')).json() as { templates: { id: string; focus: string; exercises: { sequenceGroup?: string }[] }[] };
    const stored = boot.templates.find(template => template.id === templateId)!;
    expect(stored.focus).toBe('Push');
    expect(stored.exercises.map(exercise => exercise.sequenceGroup ?? '')).toEqual(['', 'A1', 'A2']);

    // Deleting is in the editor's own menu, behind a confirmation.
    await page.getByRole('button', { name: `Actions for ${name} edited`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Edit workout', exact: true }).click();
    await editor.getByRole('button', { name: `Actions for ${name} edited`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete workout', exact: true }).click();
    await page.getByRole('button', { name: 'Delete workout', exact: true }).click();
    await expect(page.locator('.routine-card').filter({ hasText: name })).toHaveCount(0);
  } finally {
    await page.request.delete(`/api/templates/${templateId}`, { headers }).catch(() => {});
  }
});

test('Settings opens one section at a time, keeps it through a reload, and Back returns to the menu', async ({ page }, testInfo) => {
  await signIn(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).filter({ visible: true }).first().click();
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  const sections = page.locator('.settings-section');
  const beside = testInfo.project.name === 'desktop';
  await expect(nav.getByRole('button')).toHaveCount(7);
  // An expanded layout has room for a section beside the menu; smaller ones start on the menu alone.
  await expect(sections).toHaveCount(beside ? 1 : 0);

  await nav.getByRole('button', { name: 'Rest timer', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/rest$/);
  const rest = page.getByRole('region', { name: 'Rest timer & alerts', exact: true });
  await expect(rest).toBeVisible();
  await expect(rest.getByRole('heading', { name: 'Rest timer & alerts', exact: true })).toBeFocused();
  await expect(sections).toHaveCount(1);
  if (beside) await expect(nav.locator('[aria-current="true"]')).toContainText('Rest timer');
  else await expect(nav).toBeHidden();

  await page.reload();
  await expect(rest).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/rest$/);

  if (!beside) {
    await page.getByRole('button', { name: 'Back to settings', exact: true }).click();
    await expect(nav.getByRole('button', { name: 'Rest timer', exact: true })).toBeFocused();
    await expect(page).toHaveURL(/\/settings$/);
    // The device's own Back does the same.
    await nav.getByRole('button', { name: 'Gyms', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Gyms', exact: true })).toBeVisible();
    await page.goBack();
    await expect(nav).toBeVisible();
    await expect(sections).toHaveCount(0);
  }
});

test('Back closes the open sheet first, then walks back through tabs, and a reload keeps the tab', async ({ page }) => {
  await signIn(page);
  await clearActiveWorkout(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();

  await openTab(page, 'Workouts');
  await expect(page).toHaveURL(/\/workouts$/);
  await openTab(page, 'Exercises');
  await expect(page).toHaveURL(/\/exercises$/);

  // A reload lands on the same tab, because the address names it.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Exercises', exact: true })).toBeVisible();

  await openTab(page, 'Workouts');
  await openNewMenu(page, 'New workout');
  const editor = page.getByRole('dialog', { name: 'Build a workout' });
  await expect(editor).toBeVisible();

  // Back (the Android gesture) closes the sheet and stays on the tab beneath it.
  await page.goBack();
  await expect(editor).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Workouts', exact: true })).toBeVisible();

  // The next Back returns to the previous tab rather than leaving the app.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Exercises', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/exercises$/);

  // Closing a sheet from its own button gives its history entry back, so Back is not wasted.
  await openTab(page, 'Workouts');
  await openNewMenu(page, 'New workout');
  await editor.getByRole('button', { name: 'Close dialog' }).click();
  await expect(editor).toBeHidden();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Exercises', exact: true })).toBeVisible();
});

test('personal API tokens can be created and revoked in Settings', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings/connections');
  await page.getByRole('button', { name: 'Manage tokens' }).click();
  const name = 'Muse browser test';
  const details = page.getByRole('textbox', { name: 'Token name' });
  await details.fill(name);
  const create = page.getByRole('button', { name: 'Create token' });
  // Let Playwright wait for scrolling and pointer hit-testing to settle on phones.
  await create.click({ trial: true });
  const target = await create.boundingBox();
  expect(target?.height).toBeGreaterThanOrEqual((page.viewportSize()?.width ?? 0) < 1024 ? 44 : 34);
  await create.click();
  const secret = page.getByRole('textbox', { name: 'Token', exact: true });
  await expect(secret).toHaveValue(/wkt_pat_[a-f0-9]{64}/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  await secret.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('token-created.png') });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(secret).toHaveCount(0);
  await expect(page.getByText('Read only', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Revoke ' + name }).click();
  await page.getByRole('button', { name: 'Confirm revoke ' + name }).click();
  await expect(page.getByRole('textbox', { name: 'Token name' })).toBeVisible();
});
