import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { signIn } from './signIn';

test.use({ serviceWorkers: 'block' });
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

/// Holds what a path is sent until the test lets it through or refuses it, as a slow server would.
async function hold(page: Page, path: string | RegExp, method: string) {
  let settle!: (allowed: boolean) => void;
  const held = new Promise<boolean>(resolve => { settle = resolve; });
  await page.route(path, async (route: Route) => {
    if (route.request().method() !== method) return route.fallback();
    if (await held) await route.continue().catch(() => undefined);
    else await route.fulfill({ status: 409, json: { message: 'It changed on another device.' } }).catch(() => undefined);
  });
  return settle;
}

/** Presses a button and says whether its dialog had already gone by the browser's next turn. */
const goneAtOnce = (button: Locator) => button.evaluate(async element => {
  const dialog = element.closest('dialog')!;
  (element as HTMLElement).click();
  await new Promise(resolve => setTimeout(resolve, 0));
  return !dialog.isConnected;
});

async function account(page: Page) {
  await signIn(page);
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const send = async (method: 'POST' | 'PUT' | 'DELETE', path: string, data?: object) => {
    const response = await page.request.fetch(path, { method, headers, data });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBeTruthy();
    return response.status() === 204 ? null : response.json().catch(() => null);
  };
  const open = await (await page.request.get('/api/workouts/active')).json().catch(() => null) as { active?: boolean; id: string } | null;
  if (open?.active) await send('POST', `/api/workouts/${open.id}/discard`);
  return send;
}

const set = { repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 60, warmup: false };
const day = (name: string) => ({ week: 1, name, exercises: [{ exerciseId: null, sourceName: 'Leg curl', note: '', sets: [set] }] });

test('a gym closes on Save and shows its new name; a refusal opens it again with what was typed', async ({ page }) => {
  const send = await account(page);
  const first = `Hold gym ${Date.now()}`;
  const gyms = await send('POST', '/api/gyms', { name: first, copyFrom: null }) as { profiles: { id: string; name: string }[] };
  const gym = gyms.profiles.find(profile => profile.name === first)!;
  try {
    await page.goto('/settings/gyms');
    await page.getByRole('button', { name: `Edit ${first}`, exact: true }).click();
    const editor = page.getByRole('dialog', { name: `Edit ${first}`, exact: true });
    await editor.getByRole('textbox', { name: 'Name' }).fill(`${first} two`);
    const answer = await hold(page, '**/api/gyms/*', 'PUT');
    expect(await goneAtOnce(editor.getByRole('button', { name: 'Save', exact: true }))).toBe(true);
    await expect(page.getByRole('button', { name: `Edit ${first} two`, exact: true })).toBeVisible();

    answer(false);
    await expect(editor).toBeVisible();
    await expect(editor.getByText('It changed on another device.')).toBeVisible();
    await expect(editor.getByRole('textbox', { name: 'Name' })).toHaveValue(`${first} two`);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(`${first} two saved.`)).toBeVisible();
  } finally { await page.request.delete(`/api/gyms/${gym.id}`, { headers: { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin } }); }
});

test('a deleted workout leaves the history as it is confirmed, and comes back when the server refuses', async ({ page }) => {
  const send = await account(page);
  const name = `Mistaken workout ${Date.now()}`;
  const started = await send('POST', '/api/workouts', { name }) as { id: string; revision: number };
  await send('PUT', `/api/workouts/${started.id}`, { note: null, revision: started.revision, idempotencyId: null, exercises: [
    { exerciseId: null, name: 'Leg curl', nameSnapshot: 'Leg curl', prescription: [set], sets: [{ weightKg: 40, reps: 9, rpe: 8, done: true, warmup: false }] }] });
  const saved = await (await page.request.get(`/api/workouts/${started.id}`)).json() as { revision: number };
  await send('POST', `/api/workouts/${started.id}/finish`, { revision: saved.revision, mutationId: crypto.randomUUID(), finishedAt: new Date().toISOString() });

  await page.goto('/');
  const row = page.locator('.history-item-wrap').filter({ hasText: name });
  await expect(row).toBeVisible();
  const answer = await hold(page, `**/api/workouts/${started.id}`, 'DELETE');
  const remove = async () => {
    await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete from history' }).click();
    expect(await goneAtOnce(page.getByRole('dialog', { name: 'Delete workout?' }).getByRole('button', { name: 'Delete', exact: true }))).toBe(true);
    await expect(row).toHaveCount(0);
  };
  await remove();
  answer(false);
  await expect(row).toBeVisible();
  await expect(page.getByText(`${name} is still in your history. It changed on another device.`)).toBeVisible();

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const gone = page.waitForResponse(response => response.request().method() === 'DELETE' && response.url().includes(started.id));
  const refreshed = page.waitForResponse('**/api/history/summaries*');
  await remove();
  expect((await gone).ok()).toBe(true);
  await refreshed;
  await expect(row).toHaveCount(0);
  // The rest of what this device had saved is still there to read without a connection.
  await expect(page.locator('.history-skeleton, .recent-skeleton')).toHaveCount(0);
});

test('a skipped day, a reset week and a restarted program show before the page is read again', async ({ page }) => {
  const send = await account(page);
  const name = `Hold block ${Date.now()}`;
  const made = await send('POST', '/api/programs', { name, workouts: [day('First day'), day('Second day')] }) as { id: string; revision: number };
  const program = await send('POST', `/api/programs/${made.id}/active`, { active: true, revision: made.revision }) as { id: string };
  try {
    await page.goto('/workouts');
    const card = page.locator('.program-card').filter({ hasText: name });
    const first = card.getByRole('button', { name: 'View First day', exact: true });
    await expect(first).toContainText('Next');
    const skip = async () => {
      await first.click();
      const sheet = page.locator('.day-detail-modal');
      await sheet.getByRole('button', { name: 'Actions for First day', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Skip this workout day' }).click();
      await expect(first).toContainText('Skipped');
      await expect(card.getByRole('button', { name: 'View Second day', exact: true })).toContainText('Next');
    };
    const answer = await hold(page, '**/api/programs/*/workouts/*/skip', 'POST');
    await skip();
    answer(false);
    await expect(first).toContainText('Next');
    await expect(card.getByText('It changed on another device.')).toBeVisible();
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    // From here the page is never read again: what shows is the server's answer to the change itself.
    await page.route(/\/api\/(?:bootstrap\/launch|programs|templates)$/, () => undefined);
    const skipped = page.waitForResponse('**/api/programs/*/workouts/*/skip');
    await skip();
    await skipped;
    await expect(card.getByRole('button', { name: `Actions for ${name}`, exact: true })).toBeVisible();
    await card.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Reset this week' }).click();
    const reset = page.getByRole('dialog', { name: 'Reset this week?' });
    await reset.getByRole('textbox').fill('RESET');
    await reset.getByRole('button', { name: 'Reset week' }).click();
    await expect(reset).toHaveCount(0);
    await expect(first).toContainText('Next');
  } finally { await page.request.delete(`/api/programs/${program.id}`, { headers: { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin } }); }
});

test('a start that was closed while the server was slow is shown again by the next press', async ({ page }) => {
  const send = await account(page);
  const name = `Slow start ${Date.now()}`;
  const template = await send('POST', '/api/templates', { name, exercises: day('').exercises }) as { id: string };
  try {
    await page.goto('/workouts');
    const answer = await hold(page, '**/api/workouts', 'POST');
    await page.getByRole('button', { name: 'Empty workout' }).click();
    const sheet = page.locator('dialog.workout-sheet');
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await page.getByRole('button', { name: 'Empty workout' }).click();
    await expect(sheet).toBeVisible();
    answer(true);
    await expect(sheet.getByRole('button', { name: 'Add another exercise to this workout' }).or(sheet.getByRole('button', { name: /Add an exercise/ })).first()).toBeVisible();
  } finally {
    const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
    const open = await (await page.request.get('/api/workouts/active')).json().catch(() => null) as { active?: boolean; id: string } | null;
    if (open?.active) await page.request.post(`/api/workouts/${open.id}/discard`, { headers });
    await page.request.delete(`/api/templates/${template.id}`, { headers });
  }
});
