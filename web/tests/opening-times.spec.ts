import { expect, request as apiRequest, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { join } from 'node:path';
import { installOpeningRecorder, OpeningReport, timeColdStart, timeOpening } from './openingTimes';

/// How long each page and pop-up takes to open on a slow phone. It reports figures rather than holding
/// them to a limit: a shared build machine is too uneven for one. Two situations are timed: `app`, the
/// installed app, whose code is already on the phone, and `web`, a first visit in a browser on a slow line.
const profile = process.env.WORKOUT_OPENING_PROFILE === 'web' ? 'web' : 'app';
const tries = Number(process.env.WORKOUT_OPENING_TRIES || 3);
/** Times only the pop-ups whose name matches, such as `rest timer|targets`. */
const wanted = new RegExp(process.env.WORKOUT_OPENING_ONLY || '', 'i');
const CPU_SLOWDOWN = 4;
const LATENCY_MS = 150;

test.describe.configure({ mode: 'serial' });
test.use({ serviceWorkers: profile === 'web' ? 'block' : 'allow', reducedMotion: 'no-preference', trace: 'off', actionTimeout: 8000 });
test.setTimeout(600000);

type Catalog = { id: string; name: string; equipment: string; category: string }[];
const DAY_NAMES = ['Push day', 'Pull day', 'Leg day', 'Upper day'];
const storage = () => join(process.env.WORKOUT_TEST_AUTH_DIRECTORY || 'tests/.auth', 'lifter.json');
let firstLift = '';

async function seed(api: APIRequestContext, origin: string) {
  const headers = { 'X-Workout-Request': '1', Origin: origin };
  const send = async (method: 'POST' | 'PUT', path: string, data?: object) => {
    const response = await api.fetch(path, { method, headers, data });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBeTruthy();
    return response.json().catch(() => null);
  };
  const catalog = await (await api.get('/api/exercises')).json() as Catalog;
  const barbell = catalog.filter(item => item.equipment === 'Barbell');
  const others = catalog.filter(item => ['Dumbbell', 'Machine', 'Cable'].includes(item.equipment));
  firstLift = barbell[0].name;
  const day = (index: number) => [barbell[index % barbell.length], ...Array.from({ length: 5 }, (_, at) => others[(index * 5 + at) % others.length])]
    .map(item => ({ exerciseId: item.id, sourceName: item.name,
      sets: Array.from({ length: 4 }, () => ({ repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90, warmup: false })) }));
  const templates: { id: string }[] = [];
  for (let index = 0; index < 6; index++) templates.push(await send('POST', '/api/templates', { name: `Saved workout ${index + 1}`, focus: '', note: '', exercises: day(index) }));
  for (let index = 0; index < 24; index++) {
    const started = await send('POST', '/api/workouts', { templateId: templates[index % 6].id });
    const saved = await send('PUT', `/api/workouts/${started.id}`, { note: null, revision: started.revision, idempotencyId: null,
      exercises: started.exercises.map((row: { name: string; sets: { id: string }[] }) => ({ ...row, nameSnapshot: row.name,
        sets: row.sets.map(set => ({ id: set.id, weightKg: 40 + index, reps: 9, rpe: 8, durationSeconds: null, done: true, warmup: false })) })) });
    await send('POST', `/api/workouts/${started.id}/finish`, { revision: saved.revision, mutationId: crypto.randomUUID(), finishedAt: new Date().toISOString() });
  }
  const workouts = (weeks: number) => Array.from({ length: weeks * 4 }, (_, index) => ({ week: Math.floor(index / 4) + 1, name: DAY_NAMES[index % 4], exercises: day(index) }));
  for (const name of ['Library block one', 'Library block two']) {
    const made = await send('POST', '/api/programs', { name, workouts: workouts(1) });
    await send('POST', `/api/programs/${made.id}/active`, { active: false, revision: made.revision });
  }
  await send('POST', '/api/programs', { name: 'Strength block', workouts: workouts(1) });
}

test.beforeAll(async ({ baseURL }) => {
  const api = await apiRequest.newContext({ baseURL, storageState: storage() });
  const templates = await (await api.get('/api/templates')).json() as unknown[];
  const catalog = await (await api.get('/api/exercises')).json() as Catalog;
  firstLift = catalog.filter(item => item.equipment === 'Barbell')[0].name;
  if (!templates.length) await seed(api, new URL(baseURL!).origin);
  await api.dispose();
});

/// A signed-in phone, slowed down, with everything a launch leaves running already done.
async function slowPhone(page: Page) {
  await page.addInitScript(installOpeningRecorder);
  await page.route('**/api/ai/conversation', async route => {
    await new Promise(done => setTimeout(done, LATENCY_MS));
    await route.fulfill({ json: { conversationId: null, conversationVersion: 0, state: null, messages: [], pendingActionBatches: [] } }).catch(() => undefined);
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  if (profile === 'app') await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: LATENCY_MS, downloadThroughput: 200000, uploadThroughput: 100000 });
}

async function restart(page: Page, path = '/') {
  await page.goto(path);
  await expect(page.locator('[data-page-heading]').first()).toBeVisible({ timeout: 30000 });
  // A workout in progress keeps asking the server for news, so its line never falls quiet.
  if (!await page.locator('dialog.workout-sheet[open]').count()) await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
}

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).filter({ visible: true });
const tab = (page: Page, name: string) => button(page, name).first();
const PAGES = [['Workouts', 'program'], ['Muscles', 'body'], ['Exercises', 'exercises'], ['Settings', 'settings'], ['Overview', 'overview']] as const;

function finish(report: OpeningReport, part: string) {
  const lines = report.lines(profile);
  console.log([`OPENING-START|${part}`, ...lines, 'OPENING-END'].join('\n'));
  for (const failure of report.failed) console.log(`OPENING-MISSED|${profile}|${failure}`);
}

test('moving between pages', async ({ page }) => {
  const report = new OpeningReport();
  await slowPhone(page);
  for (let attempt = 0; attempt < tries; attempt++) {
    await restart(page);
    for (const visit of ['first', 'again']) {
      for (const [name, scene] of PAGES) {
        if (visit === 'first' && scene === 'overview') { await tab(page, name).click(); await page.waitForTimeout(700); continue; }
        report.add(`page ${name} ${visit}`, await timeOpening(page, tab(page, name), { kind: 'page', name: scene }));
        await page.waitForTimeout(300);
      }
    }
    report.add('page Back to Settings', await timeOpening(page, () => page.evaluate(() => window.history.back()), { kind: 'page', name: 'settings', start: 'popstate' }));
  }
  finish(report, 'moving');
});

test('starting on each page', async ({ page }) => {
  const report = new OpeningReport();
  await slowPhone(page);
  for (let attempt = 0; attempt < tries; attempt++) {
    for (const [path, scene, name] of [['/', 'overview', 'Overview'], ['/workouts', 'program', 'Workouts'], ['/muscles', 'body', 'Muscles'], ['/exercises', 'exercises', 'Exercises'], ['/settings', 'settings', 'Settings']]) {
      report.add(`cold start ${name}`, await timeColdStart(page, path, { kind: 'page', name: scene }));
      await page.waitForLoadState('networkidle');
    }
  }
  finish(report, 'starting');
});

type Popup = { name: string; dialog: string; press: (page: Page) => Locator; before?: (page: Page) => Promise<unknown>; has?: string };

async function popups(page: Page, report: OpeningReport, list: Popup[], path: string, prepare?: (page: Page) => Promise<unknown>) {
  for (const popup of list) {
    if (!wanted.test(popup.name)) continue;
    for (let attempt = 0; attempt < tries; attempt++) {
      try {
        await restart(page, path);
        await prepare?.(page);
        for (const visit of ['first', 'again']) {
          await popup.before?.(page);
          report.add(`${popup.name} ${visit}`, await timeOpening(page, popup.press(page), { kind: 'dialog', name: popup.dialog, has: popup.has }));
          for (let press = 0; await page.locator('dialog[open]:not(.workout-sheet)').count(); press++) {
            // One that Escape leaves open would be pressed at until the whole run is out of time.
            if (press === 4) throw new Error(`${popup.name} stays open`);
            await page.keyboard.press('Escape');
            await page.waitForTimeout(350);
          }
        }
      } catch (failure) {
        report.add(`${popup.name} first`, failure instanceof Error ? failure.message.split('\n')[0] : String(failure));
      }
    }
  }
}

const menu = (trigger: string | RegExp) => async (page: Page) => { await button(page, trigger).first().click(); await page.waitForTimeout(450); };
const item = (name: string) => (page: Page) => page.getByRole('menuitem', { name });

test('pop-ups over Overview', async ({ page }) => {
  const report = new OpeningReport();
  await slowPhone(page);
  await popups(page, report, [
    { name: 'Start preview', dialog: 'day', press: page => button(page, 'Start next workout') },
    { name: 'Workout summary', dialog: 'Saved workout', press: page => page.locator('.history-row').first() },
    { name: 'All history', dialog: 'Workout history', press: page => page.locator('.history-show-all') },
    { name: 'Training calendar', dialog: 'Training calendar', has: '.calendar-sheet-body', press: page => button(page, /Open calendar$/) },
    { name: 'Ask AI', dialog: 'Ask AI', press: page => button(page, 'Ask AI') }
  ], '/');
  finish(report, 'overview');
});

test('pop-ups over the other pages', async ({ page }) => {
  const report = new OpeningReport();
  await slowPhone(page);
  await popups(page, report, [
    { name: 'Program day', dialog: 'day', press: page => button(page, /^View Push day/).first() },
    { name: 'New workout', dialog: 'Build a workout', before: menu('New'), press: item('New workout') },
    { name: 'Edit workout', dialog: 'Edit workout', before: menu(/^Actions for Saved workout 1/), press: item('Edit workout') }
  ], '/workouts');
  await popups(page, report, [
    { name: 'Exercise details', dialog: '', press: page => page.locator('.exercise-card').first() },
    { name: 'Create exercise', dialog: 'Create custom exercise', press: page => button(page, 'Create exercise') }
  ], '/exercises');
  await popups(page, report, [
    { name: 'Equipment weights', dialog: 'Dumbbell weights', press: page => button(page, 'Edit Dumbbell weights') }
  ], '/settings/weights');
  finish(report, 'others');
});

test('the workout and its pop-ups', async ({ page }) => {
  const report = new OpeningReport();
  await slowPhone(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const templates = await (await page.request.get('/api/templates')).json() as { id: string; name: string }[];
  const saved = templates.find(template => template.name === 'Saved workout 1')!;
  const started = await page.request.post('/api/workouts', { headers, data: { templateId: saved.id } });
  expect(started.ok(), await started.text()).toBeTruthy();
  const sheet = (page: Page) => expect(page.locator('dialog.workout-sheet[open] .set-log-checkbox').first()).toBeVisible();
  const inSheet = (page: Page, name: string | RegExp) => page.locator('dialog.workout-sheet').getByRole('button', { name, exact: typeof name === 'string' });
  const actions = menu(new RegExp(`^Actions for ${firstLift}`));
  try {
    for (let attempt = 0; wanted.test('Reopened in a workout') && attempt < tries; attempt++) {
      report.add('Reopened in a workout', await timeColdStart(page, '/', { kind: 'dialog', name: 'Saved workout', has: '.set-log-checkbox' }));
      await page.waitForTimeout(1500);
    }
    for (let attempt = 0; wanted.test('Resume workout') && attempt < tries; attempt++) {
      await restart(page); await sheet(page);
      for (const visit of ['first', 'again']) {
        await inSheet(page, 'Minimize workout').click();
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await page.waitForTimeout(500);
        report.add(`Resume workout ${visit}`, await timeOpening(page, button(page, 'Resume workout').first(), { kind: 'dialog', name: 'Saved workout', has: '.set-log-checkbox' }));
      }
    }
    await popups(page, report, [
      { name: 'Targets', dialog: 'targets', press: page => inSheet(page, 'Targets').first() },
      { name: 'Rest timer', dialog: 'rest timer', press: page => inSheet(page, /^Edit rest timer/).first() },
      { name: 'Exercise details in a workout', dialog: firstLift, press: page => inSheet(page, /progress and history$/).first() },
      { name: 'Plate calculator', dialog: 'Plate calculator', before: actions, press: item('Plate calculator'), has: '.plate-calculator-body' },
      { name: 'Weight settings', dialog: 'weights', before: actions, press: item('Weight settings') },
      { name: 'Swap exercise', dialog: 'Swap', before: actions, press: item('Swap') },
      { name: 'Add exercise', dialog: 'Add', press: page => inSheet(page, 'Add another exercise to this workout') },
      { name: 'Adjust duration', dialog: 'Adjust duration', before: menu('Workout options'), press: item('Adjust duration') },
      { name: 'Workout details', dialog: 'Workout details', before: menu('Workout options'), press: item('Workout details') },
      { name: 'Discard workout', dialog: 'Discard this workout', before: menu('Workout options'), press: item('Discard workout') },
      { name: 'Reps keypad', dialog: 'Reps', press: page => page.locator('dialog.workout-sheet').getByRole('spinbutton', { name: /set 1 reps$/ }).first() }
    ], '/', sheet);
  } finally {
    finish(report, 'workout');
    const open = await (await page.request.get('/api/workouts/active')).json().catch(() => null) as { active?: boolean; id: string } | null;
    if (open?.active) await page.request.post(`/api/workouts/${open.id}/discard`, { headers });
  }
});
