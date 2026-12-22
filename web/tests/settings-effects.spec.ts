import { expect, test } from '@playwright/test';
import { signIn } from './signIn';
import { openSettingsSection } from './settingsMenu';

test.use({ actionTimeout: 10000 });

test('settings changes (theme, weight unit, track RIR) take effect immediately in a resumed active workout', async ({ page }, info) => {
  await signIn(page, 'e2e-lifter');
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const active = await (await page.request.get('/api/workouts/active')).json();
  if (active) await page.request.post(`/api/workouts/${active.id}/discard`, { headers, timeout: 15000 });

  const catalog = await (await page.request.get('/api/exercises')).json();
  const bench = catalog.find((exercise: { name: string }) => exercise.name === 'Barbell bench press') ?? catalog[0];
  const set = { repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 120 };
  const created = await page.request.post('/api/templates', {
    headers,
    timeout: 15000,
    data: {
      name: `Settings effects ${info.project.name} ${Date.now()}`,
      focus: '',
      note: '',
      exercises: [{ exerciseId: bench.id, sourceName: bench.name, sets: [set, set] }]
    }
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const templateId = (await created.json()).id as string;
  let sessionId: string | undefined;

  try {
    // Ensure clean starting preferences: kg, dark, trackRir: true.
    await page.request.put('/api/preferences', {
      headers,
      data: { unit: 'kg', theme: 'dark', restAlerts: true, trackRir: true }
    });

    const started = await page.request.post('/api/workouts', { headers, timeout: 15000, data: { templateId } });
    expect(started.ok(), await started.text()).toBeTruthy();
    const session = await started.json();
    sessionId = session.id;

    await page.goto('/');
    const sheet = page.getByRole('dialog', { name: session.name, exact: true });
    await expect(sheet).toBeVisible();

    // Log a set so a local recovery record exists for this active workout.
    await sheet.getByRole('button', { name: `Log ${bench.name} set 1`, exact: true }).click();
    await expect(sheet.locator('.workout-set-table-head')).toContainText('kg');
    await expect(sheet.locator('.workout-set-table-head')).toContainText('RIR');

    // Minimize workout, navigate to Settings, and toggle Appearance, Weight unit, and Track RIR.
    await sheet.getByRole('button', { name: 'Minimize workout' }).click();
    await expect(sheet).toBeHidden();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await openSettingsSection(page, 'General');

    // 1. Appearance: Dark -> Light
    await page.getByRole('group', { name: 'Appearance' }).getByRole('button', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // 2. Weight unit: kg -> lb
    await page.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'Pounds (lb)' }).click();

    // 3. Track RIR: on -> off
    await openSettingsSection(page, 'Training');
    await page.getByRole('switch', { name: 'Track reps in reserve (RIR)' }).click();

    // Resume the active workout directly from Settings and confirm live preferences apply immediately.
    await page.getByRole('button', { name: new RegExp(`Resume.*${session.name}`, 'i') }).click();
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.workout-set-table-head')).toContainText('lb');
    await expect(sheet.locator('.workout-set-table-head')).not.toContainText('RIR');
  } finally {
    await page.request.put('/api/preferences', {
      headers,
      data: { unit: 'kg', theme: 'dark', restAlerts: true, trackRir: true }
    }).catch(() => undefined);
    if (sessionId) await page.request.post(`/api/workouts/${sessionId}/discard`, { headers, timeout: 15000 }).catch(() => undefined);
    await page.request.delete(`/api/templates/${templateId}`, { headers, timeout: 15000 }).catch(() => undefined);
  }
});

test('Default rest saves the account rest that empty workouts start with', async ({ page }, info) => {
  await signIn(page, 'e2e-lifter');
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const original = (await (await page.request.get('/api/bootstrap')).json()).preferences;
  try {
    await page.goto('/settings/rest');
    const rest = page.locator('#settings-rest');
    const picker = rest.getByRole('button', { name: 'Default rest', exact: true });
    await picker.scrollIntoViewIfNeeded();
    await expect(picker).toContainText(/min|sec/);
    await picker.click();
    await page.getByRole('option', { name: '2 min 30 sec', exact: true }).click();
    await expect(picker).toContainText('2 min 30 sec');
    await expect.poll(async () => (await (await page.request.get('/api/bootstrap')).json()).preferences.restSeconds).toBe(150);
    await rest.screenshot({ path: info.outputPath('default-rest.png') });
  } finally {
    await page.request.put('/api/preferences', { headers, data: original });
  }
});
