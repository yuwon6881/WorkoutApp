import { randomUUID } from 'node:crypto';
import { expect, request, test, type Page } from '@playwright/test';
import { signIn } from './signIn';

test.use({ actionTimeout: 10000 });

const openTab = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();
const appHeaders = (page: Page) => ({ 'X-Workout-Request': '1', Origin: new URL(page.url()).origin });

async function revokeTokens(page: Page) {
  const tokens = await (await page.request.get('/api/personal-api-tokens')).json() as { id: string }[];
  for (const token of tokens) await page.request.delete(`/api/personal-api-tokens/${token.id}`, { headers: appHeaders(page) });
}

/// The whole path that replaced the import screen: the app says how, a token carries the permission, an agent creates
/// the program with nothing but that token, and the open app shows it.
test('a program an agent creates with a token arrives in the open app', async ({ page }, info) => {
  await signIn(page);
  await revokeTokens(page);
  await openTab(page, 'Workouts');

  await page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: 'Add from a PDF', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/connections$/);
  const card = page.getByRole('article', { name: 'Personal API tokens' });
  await expect(card.getByRole('heading', { name: 'Add a program from a PDF' })).toBeInViewport();

  await card.getByRole('button', { name: 'Manage tokens', exact: true }).click();
  const allow = card.getByRole('switch', { name: 'Allow creating programs' });
  await expect(allow).toHaveAttribute('aria-checked', 'false');
  await card.getByLabel('Token name').fill('PDF agent');
  await allow.click();
  await card.getByRole('button', { name: 'Create token', exact: true }).click();
  await expect(card.getByRole('heading', { name: '“PDF agent” is ready' })).toBeVisible();
  const secret = await card.getByLabel('Token', { exact: true }).inputValue();
  await card.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(card.getByRole('list', { name: 'Active tokens' })).toContainText('Can create programs');

  // The next token starts from read only again.
  await card.getByRole('button', { name: 'New token', exact: true }).click();
  await expect(allow).toHaveAttribute('aria-checked', 'false');
  await card.getByRole('button', { name: 'Cancel', exact: true }).click();

  await openTab(page, 'Workouts');
  await expect(page.getByRole('heading', { name: 'Workout library' })).toBeVisible();
  const name = `Agent program ${info.project.name} ${Date.now()}`;
  const agent = await request.newContext({ baseURL: new URL(page.url()).origin, extraHTTPHeaders: { Authorization: `Bearer ${secret}` }, storageState: { cookies: [], origins: [] } });
  let programId: string | undefined;
  try {
    const document = { version: 2, requestId: randomUUID(), program: { name, days: [
      { weeks: [1, 2], name: 'Push', repeatGroup: 'push', exercises: [{ sourceName: 'Barbell bench press', sets: [{ count: 3, repMin: 6, repMax: 8, rir: '2' }] }] },
      { weeks: [1, 2], name: 'Rest', isRestDay: true, exercises: [] }
    ] } };
    const checked = await (await agent.post('/api/personal-api/programs/check', { data: document })).json();
    expect(checked, JSON.stringify(checked)).toMatchObject({ ready: true });
    const created = await agent.post('/api/personal-api/programs', { data: document });
    expect(created.status(), await created.text()).toBe(201);
    const reply = await created.json();
    programId = reply.programId;
    expect(reply.url).toMatch(/\/open\/workouts$/);

    // Coming back to the app is enough; nothing on the page asks for a refresh.
    await expect(page.getByText(name)).toHaveCount(0);
    await page.evaluate(() => {
      const now = Date.now.bind(Date);
      Date.now = () => now() + 60_000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByText(name).first()).toBeVisible();
  } finally {
    await agent.dispose();
    if (programId) await page.request.delete(`/api/programs/${programId}`, { headers: appHeaders(page) });
    await revokeTokens(page);
  }
});

test('Back from the steps leads to the Settings menu, then to Workouts', { tag: '@phone' }, async ({ page }) => {
  await signIn(page);
  await openTab(page, 'Workouts');
  await page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: 'Add from a PDF', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Connected apps', exact: true })).toBeVisible();

  if ((page.viewportSize()?.width ?? 0) < 1024) {
    await page.getByRole('button', { name: 'Back to settings', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
    await expect(page).toHaveURL(/\/settings$/);
  }
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Workouts', exact: true })).toBeVisible();
});

test('an old import link opens Workouts', async ({ page }) => {
  await signIn(page);
  await page.goto('/import');
  await expect(page.getByRole('heading', { name: 'Workouts', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/workouts$/);
});
