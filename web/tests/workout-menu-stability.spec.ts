import { expect, test } from '@playwright/test';
import { signIn } from './signIn';

// Keep CSS animations enabled so entrance transforms like `menu-lift` run during initial layout.
test.use({ actionTimeout: 10000, reducedMotion: 'no-preference' });

test('top bar actions have breathing room and dropdown menus stay anchored on hover', async ({ page }, info) => {
  await signIn(page, 'e2e-lifter');
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const active = await (await page.request.get('/api/workouts/active')).json();
  if (active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers, timeout: 15000 });

  const catalog = await (await page.request.get('/api/exercises')).json();
  const bench = catalog.find((exercise: { name: string }) => exercise.name === 'Barbell bench press') ?? catalog[0];
  const set = { repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 150, restText: '2-3 min' };
  const created = await page.request.post('/api/templates', {
    headers,
    timeout: 15000,
    data: {
      name: `Menu stability ${info.project.name} ${Date.now()}`,
      focus: '',
      note: '',
      exercises: [{ exerciseId: bench.id, sourceName: bench.name, sets: [set, set] }]
    }
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const templateId = (await created.json()).id as string;
  let sessionId: string | undefined;

  try {
    const started = await page.request.post('/api/workouts', { headers, timeout: 15000, data: { templateId } });
    expect(started.ok(), await started.text()).toBeTruthy();
    const session = await started.json();
    sessionId = session.id;

    await page.goto('/');
    const sheet = page.getByRole('dialog', { name: session.name, exact: true });
    await expect(sheet).toBeVisible();

    const pauseBtn = sheet.getByRole('button', { name: /Pause workout|Resume workout/ });
    const optionsBtn = sheet.getByRole('button', { name: 'Workout options' });
    // The sheet opens from slightly smaller than it is, which narrows the gap until it has stood still.
    await expect.poll(async () => {
      const pauseBox = (await pauseBtn.boundingBox())!;
      const optionsBox = (await optionsBtn.boundingBox())!;
      return optionsBox.x - (pauseBox.x + pauseBox.width);
    }).toBeGreaterThanOrEqual(6);

    // 1. Top-bar "Workout options" dropdown must keep identical inline coordinates after hover.
    await optionsBtn.click();
    const topMenu = page.getByRole('menu', { name: 'Workout options' });
    await expect(topMenu).toBeVisible();
    const initialTopStyle = await topMenu.evaluate(el => ({
      left: (el as HTMLElement).style.left,
      top: (el as HTMLElement).style.top
    }));

    // Wait for entrance animation, then hover multiple items to fire CSS hover transitions.
    await page.waitForTimeout(300);
    await topMenu.getByRole('menuitem').first().hover();
    await page.waitForTimeout(250);
    await topMenu.getByRole('menuitem').last().hover();
    await page.waitForTimeout(250);

    const afterHoverTopStyle = await topMenu.evaluate(el => ({
      left: (el as HTMLElement).style.left,
      top: (el as HTMLElement).style.top
    }));
    expect(afterHoverTopStyle).toEqual(initialTopStyle);
    await page.keyboard.press('Escape');
    await expect(topMenu).toBeHidden();

    // 2. Exercise-section three-dots menu must also keep identical inline coordinates after hover.
    const exerciseMenuBtn = sheet.locator('.workout-action-pills .ui-menu-trigger').first();
    await exerciseMenuBtn.click();
    const exerciseMenu = page.getByRole('menu', { name: new RegExp(`Actions for ${bench.name}`, 'i') });
    await expect(exerciseMenu).toBeVisible();
    const initialExStyle = await exerciseMenu.evaluate(el => ({
      left: (el as HTMLElement).style.left,
      top: (el as HTMLElement).style.top
    }));

    await page.waitForTimeout(300);
    await exerciseMenu.getByRole('menuitem').first().hover();
    await page.waitForTimeout(250);
    await exerciseMenu.getByRole('menuitem').last().hover();
    await page.waitForTimeout(250);

    const afterHoverExStyle = await exerciseMenu.evaluate(el => ({
      left: (el as HTMLElement).style.left,
      top: (el as HTMLElement).style.top
    }));
    expect(afterHoverExStyle).toEqual(initialExStyle);
  } finally {
    if (sessionId) await page.request.post(`/api/workouts/${sessionId}/discard`, { headers, timeout: 15000 });
    await page.request.delete(`/api/templates/${templateId}`, { headers, timeout: 15000 });
  }
});
