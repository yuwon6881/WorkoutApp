import { expect, test, type Locator, type Page } from '@playwright/test';
import { signIn } from './signIn';
import type { Session } from '../src/types';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

/// Opens a workout holding one exercise that moves in 2.5 kg steps, runs the checks, and clears up.
async function withWorkout(page: Page, label: string, check: (workout: Locator, exerciseId: string) => Promise<void>) {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const bootstrap = await (await page.request.get('/api/bootstrap')).json();
  if (bootstrap.activeWorkout?.active) await page.request.post(`/api/workouts/${bootstrap.activeWorkout.id}/discard`, { headers });
  const name = `Step press ${label} ${Date.now()}`;
  const created = await page.request.post('/api/exercises/custom', { headers, data: { name, muscle: 'Chest', equipment: 'Barbell', loadModel: 'external', loadStepKg: 2.5 } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const exercise = await created.json();
  let templateId: string | undefined, sessionId: string | undefined;
  try {
    const template = await page.request.post('/api/templates', { headers, data: { name: 'Step workout',
      exercises: [{ exerciseId: exercise.id, sourceName: name, sets: [{ repMin: 5, repMax: 8, targetRpe: 8, restSeconds: 0 }] }] } });
    expect(template.ok(), await template.text()).toBeTruthy();
    templateId = (await template.json()).id;
    const started = await page.request.post('/api/workouts', { headers, data: { templateId } });
    expect(started.ok(), await started.text()).toBeTruthy();
    const session: Session = await started.json();
    sessionId = session.id;
    await page.goto('/');
    await check(page.getByRole('dialog', { name: session.name, exact: true }), exercise.id);
  } finally {
    if (sessionId) await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
    if (templateId) await page.request.delete(`/api/templates/${templateId}`, { headers });
    await page.request.delete(`/api/exercises/custom/${exercise.id}`, { headers });
  }
}

test('the weight keys land on the weights the exercise has', async ({ page }, info) => {
  await withWorkout(page, info.project.name, async workout => {
    const field = workout.getByRole('spinbutton').first();
    await expect(field).toBeVisible();
    if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
      await field.tap();
      const sheet = page.getByRole('dialog', { name: 'Weight', exact: true });
      const keypad = sheet.getByRole('group', { name: 'Numeric keypad', exact: true });
      for (const digit of ['6', '1']) await keypad.getByRole('button', { name: digit, exact: true }).tap();
      // Between two steps, a press lands on the next weight there is, not on 61 plus or minus a step.
      await expect(sheet.getByRole('button', { name: /: 60 kg$/ })).toBeVisible();
      await sheet.getByRole('button', { name: /: 62\.5 kg$/ }).tap();
      await sheet.getByRole('button', { name: /: 65 kg$/ }).tap();
      await expect(sheet.getByRole('button', { name: /: 67\.5 kg$/ })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.screenshot({ path: info.outputPath('weight-keypad.png') });
      await sheet.getByRole('button', { name: /^(Done|Save)/ }).tap();
      await expect(sheet).toHaveCount(0);
      await expect(field).toHaveValue('65');
      return;
    }
    await field.fill('61');
    await expect(workout.getByRole('button', { name: /: 60 kg$/ })).toBeVisible();
    await workout.getByRole('button', { name: /: 62\.5 kg$/ }).click();
    await expect(field).toHaveValue('62.5');
    await field.press('ArrowDown');
    await expect(field).toHaveValue('60');
    // Holding keeps stepping, and letting go is not one more step.
    const plus = await workout.getByRole('button', { name: /: 62\.5 kg$/ }).boundingBox();
    await page.mouse.move(plus!.x + plus!.width / 2, plus!.y + plus!.height / 2);
    await page.mouse.down();
    await expect.poll(async () => Number(await field.inputValue())).toBeGreaterThanOrEqual(67.5);
    await page.mouse.up();
    const held = await field.inputValue();
    expect(Number(held) % 2.5).toBe(0);
    await page.waitForTimeout(400);
    await expect(field).toHaveValue(held);
  });
});
