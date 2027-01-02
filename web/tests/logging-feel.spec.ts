import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { signIn } from './signIn';

type Workout = { sheet: Locator; session: { id: string; name: string }; names: string[] };
type Exercise = { equipment?: string; loadModel?: string; trackingMode?: string; sets: object[] };
/// A phone-sized window; with a mouse its fields are typed into rather than opening the keypad.
const PHONE = { width: 390, height: 844 };
const set = { repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90 };

/// Opens a workout of made-up exercises, as a saved workout or as the first day of a two-week program.
async function withWorkout(page: Page, info: TestInfo, exercises: Exercise[], run: (workout: Workout) => Promise<void>, program = false) {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const send = async (method: 'POST' | 'DELETE', path: string, data?: object) => {
    const response = await page.request.fetch(path, { method, headers, data });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBeTruthy();
    return response.status() === 204 ? null : response.json().catch(() => null);
  };
  const open = async () => (await page.request.get('/api/workouts/active')).json().catch(() => null);
  const left = await open();
  if (left?.active) await send('POST', `/api/workouts/${left.id}/discard`);
  const stamp = `${info.project.name} ${Date.now()}`;
  const made: { id: string; name: string }[] = [];
  let plan: string | undefined;
  try {
    for (const [index, { sets: _sets, ...kind }] of exercises.entries()) {
      made.push(await send('POST', '/api/exercises/custom', { name: `Feel ${index + 1} ${stamp}`, muscle: 'Chest', equipment: 'Barbell', loadModel: 'external', ...kind }));
    }
    const rows = made.map((exercise, index) => ({ exerciseId: exercise.id, sourceName: exercise.name, restSeconds: 90, sets: exercises[index].sets }));
    let templateId: string;
    if (program) {
      const created = await send('POST', '/api/programs', { name: `Feel ${stamp}`, workouts: [{ week: 1, name: 'First', exercises: rows }, { week: 2, name: 'Second', exercises: rows }] });
      plan = `/api/programs/${created.id}`;
      if (!created.active) await send('POST', `${plan}/active`, { active: true, revision: created.revision });
      templateId = created.workouts[0].id;
    } else {
      templateId = (await send('POST', '/api/templates', { name: `Feel ${stamp}`, exercises: rows })).id;
      plan = `/api/templates/${templateId}`;
    }
    const session = await send('POST', '/api/workouts', { templateId });
    await page.goto('/');
    const sheet = page.getByRole('dialog', { name: session.name, exact: true });
    await expect(sheet).toBeVisible();
    await run({ sheet, session, names: made.map(exercise => exercise.name) });
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const active = await open();
    if (active?.active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers });
    if (plan) await page.request.delete(plan, { headers });
    for (const exercise of made) await page.request.delete(`/api/exercises/custom/${exercise.id}`, { headers });
  }
}

async function fill(sheet: Locator, name: string, number: number, weight: string, reps: string) {
  await sheet.getByRole('spinbutton', { name: `${name} set ${number} weight`, exact: true }).fill(weight);
  const field = sheet.getByRole('spinbutton', { name: `${name} set ${number} reps`, exact: true });
  await field.fill(reps);
  await field.blur();
}
const tick = (sheet: Locator, name: string, number: number, way = 'Log') => sheet.getByRole('button', { name: `${way} ${name} set ${number}`, exact: true });
const restBar = (sheet: Locator) => sheet.getByRole('group', { name: 'Rest', exact: true });

test('the last tick of an exercise is seen before the page turns, and a second press keeps the page', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await withWorkout(page, info, [{ sets: [set] }, { sets: [set] }], async ({ sheet, names }) => {
    await fill(sheet, names[0], 1, '60', '8');
    // What each frame shows from the press on: the row as just logged, then the next exercise's page.
    const seen = await tick(sheet, names[0], 1).evaluate(async (button, next) => {
      const row = button.closest('.workout-set-row')!;
      const page = row.closest('.workout-page')!.parentElement!;
      const pressed = performance.now();
      let sweptAt = 0;
      (button as HTMLElement).click();
      for (;;) {
        await new Promise(requestAnimationFrame);
        const now = performance.now() - pressed;
        if (!sweptAt && row.isConnected && row.classList.contains('just-logged')) sweptAt = now;
        if (page.textContent!.includes(next) && !row.isConnected || now > 4000) return { sweptAt, turnedAt: now };
      }
    }, `${names[1]}`);
    expect(seen.sweptAt).toBeGreaterThan(0);
    expect(seen.turnedAt - seen.sweptAt).toBeGreaterThan(180);
    expect(seen.turnedAt).toBeLessThan(4000);
    await expect(tick(sheet, names[1], 1)).toBeVisible();

    // Taken back while it is still being shown: the lifter stays on the set they are correcting.
    await sheet.getByRole('tab', { name: new RegExp(names[0]) }).click();
    await tick(sheet, names[0], 1, 'Unlog').click();
    await expect(tick(sheet, names[0], 1)).toBeVisible();
    await tick(sheet, names[0], 1).evaluate(async button => {
      (button as HTMLElement).click();
      while (button.getAttribute('aria-pressed') !== 'true') await new Promise(requestAnimationFrame);
      (button as HTMLElement).click();
    });
    await page.waitForTimeout(600);
    await expect(tick(sheet, names[0], 1)).toBeVisible();
  });
});

test('taking a tick back ends the rest it started and no other', async ({ page }, info) => {
  await withWorkout(page, info, [{ sets: [set, set, set] }], async ({ sheet, session, names: [name] }) => {
    const restOnServer = async () => (await (await page.request.get(`/api/workouts/${session.id}`)).json()).rest?.status;
    await fill(sheet, name, 1, '60', '8');
    await tick(sheet, name, 1).click();
    await expect(restBar(sheet)).toBeVisible();
    await expect.poll(restOnServer).toBe('running');
    // A longer rest is still the same one.
    await restBar(sheet).getByRole('button', { name: 'Add 30 seconds of rest' }).click();
    await tick(sheet, name, 1, 'Unlog').click();
    await expect(restBar(sheet)).toHaveCount(0);
    await expect.poll(restOnServer).toBe('idle');

    await tick(sheet, name, 1).click();
    await expect(restBar(sheet)).toBeVisible();
    await tick(sheet, name, 2).click();
    await expect(tick(sheet, name, 2, 'Unlog')).toBeVisible();
    await tick(sheet, name, 1, 'Unlog').click();
    await expect(tick(sheet, name, 1)).toBeVisible();
    await page.waitForTimeout(400);
    await expect(restBar(sheet)).toBeVisible();
  });
});

test('unticking an earlier set with no signal leaves the rest of the later one counting', async ({ page }, info) => {
  await withWorkout(page, info, [{ sets: [set, set, set] }], async ({ sheet, names: [name] }) => {
    await page.route(/\/api\/workouts\//, route => route.abort('internetdisconnected'));
    await fill(sheet, name, 1, '60', '8');
    await tick(sheet, name, 1).click();
    await expect(restBar(sheet)).toBeVisible();
    await tick(sheet, name, 2).click();
    await expect(tick(sheet, name, 2, 'Unlog')).toBeVisible();
    // The later rest is still waiting to be sent, so what this device kept of it is what the clock follows.
    await tick(sheet, name, 1, 'Unlog').click();
    await expect(tick(sheet, name, 1)).toBeVisible();
    await page.waitForTimeout(600);
    await expect(restBar(sheet)).toBeVisible();
  });
});

test('a skipped rest slides away over the button that follows it', async ({ page }, info) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await withWorkout(page, info, [{ sets: [set, set] }], async ({ sheet, names: [name] }) => {
    await fill(sheet, name, 1, '60', '8');
    await tick(sheet, name, 1).click();
    await expect(restBar(sheet)).toBeVisible();
    const left = await restBar(sheet).getByRole('button', { name: 'Skip', exact: true }).evaluate(async button => {
      const sheet = button.closest('.workout-sheet')!;
      // Nobody can press it before it has landed.
      await Promise.all(button.closest('.workout-rest-dock')!.getAnimations().map(animation => animation.finished));
      const before = button.closest('.workout-rest-dock')!.getBoundingClientRect().top;
      (button as HTMLElement).click();
      let lowest = 0; let frames = 0; let inert = true;
      const start = performance.now();
      for (;;) {
        await new Promise(requestAnimationFrame);
        const bar = sheet.querySelector<HTMLElement>('.workout-rest-dock');
        if (!bar || performance.now() - start > 3000) return { frames, moved: lowest - before, inert, took: performance.now() - start };
        if (bar.classList.contains('leaving')) { frames++; inert &&= bar.inert; lowest = Math.max(lowest, bar.getBoundingClientRect().top); }
      }
    });
    expect(left.frames).toBeGreaterThan(2);
    expect(left.moved).toBeGreaterThan(20);
    expect(left.inert).toBe(true);
    expect(left.took).toBeLessThan(1500);
  });
});

test('the log button opens the clock of a timed set that has no time yet', async ({ page }, info) => {
  await page.setViewportSize(PHONE);
  await withWorkout(page, info, [{ equipment: 'Bodyweight', loadModel: 'reps_only', trackingMode: 'duration', sets: [{ ...set, repMin: null, repMax: null, targetSeconds: 45 }] }], async ({ sheet }) => {
    await sheet.locator('.workout-log-btn').click();
    await expect(page.getByRole('dialog', { name: 'Set duration' })).toBeVisible();
  });
});

test('a program workout whose plan was left alone can be saved the moment Finish opens', async ({ page }, info) => {
  await page.setViewportSize(PHONE);
  await withWorkout(page, info, [{ sets: [set] }], async ({ sheet, session, names: [name] }) => {
    let reviews = 0;
    await page.route(`**/api/workouts/${session.id}/finish/preview`, route => { reviews++; return route.abort(); });
    await fill(sheet, name, 1, '60', '8');
    await tick(sheet, name, 1).click();
    await sheet.getByRole('button', { name: 'Finish workout', exact: true }).click();
    const save = page.getByRole('button', { name: 'Save workout', exact: true });
    await expect(save).toBeEnabled({ timeout: 1000 });
    await save.click();
    await expect(page.getByText('Workout complete', { exact: true })).toBeVisible();
    expect(reviews).toBe(0);
    await expect.poll(async () => (await (await page.request.get(`/api/workouts/${session.id}`)).json()).active, { timeout: 15000 }).toBe(false);
  }, true);
});
