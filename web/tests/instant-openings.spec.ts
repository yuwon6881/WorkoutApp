import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';

test.use({ serviceWorkers: 'block' });
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

/** Answers `path` only once the returned function is called, as a slow server would. */
async function hold(page: Page, path: string, json: () => unknown) {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(path, async route => { await held; await route.fulfill({ json: json() }).catch(() => undefined); });
  return release;
}

const askAi = (page: Page) => page.getByRole('button', { name: 'Ask AI', exact: true }).filter({ visible: true }).last();

test('a calendar day opens its workout on the tap and fills in as it is read', async ({ page }) => {
  const id = '00000000-0000-4000-8000-000000000061';
  const today = new Date();
  const day = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  // From the first read on, so the day is never pressed while it still shows what the account really did.
  await page.route('**/api/workouts/activity?*', route => route.fulfill({ json: [{ id, name: 'Full body', status: 'completed', date: day }] }));
  await signIn(page);
  const answer = await hold(page, `**/api/workouts/${id}`, () => ({
    id, name: 'Full body', active: false, revision: 1, startedAt: `${day}T08:00:00`, finishedAt: `${day}T09:00:00`, pausedAt: null, pausedSeconds: 0,
    note: 'Felt strong', volumeKg: 640, completedSets: 1, warmupSets: 0,
    exercises: [{ id: 'row-0', exerciseId: null, name: 'Bench press', position: 0, note: '', prescription: [], sequenceGroup: '', substitutions: [], progression: null,
      sets: [{ id: 'set-0', position: 0, reps: 8, weightKg: 80, rir: '2', rpe: 8, warmup: false, done: true }] }]
  }));
  await page.goto('/');
  await page.getByRole('button', { name: `${today.toDateString()}, workout completed, today`, exact: true }).click();

  const summary = page.getByRole('dialog', { name: 'Full body', exact: true });
  const figures = summary.getByRole('group', { name: 'Workout summary' });
  await expect(summary.getByText('Completed workout')).toBeVisible();
  const waiting = (await figures.boundingBox())!;
  await expect(figures).not.toContainText(/\d/);

  answer();
  await expect(figures).toContainText('60 min');
  await expect(summary.getByText('Felt strong')).toBeVisible();
  expect(Math.abs((await figures.boundingBox())!.height - waiting.height), 'the figures take the room they were given').toBeLessThanOrEqual(1);
});

test('Ask AI opens on the last conversation while it is read again', async ({ page }) => {
  const conversation = (version: number, ...answers: string[]) => ({ conversationId: '11111111-1111-1111-1111-111111111111', conversationVersion: version, state: null,
    messages: answers.flatMap(content => [{ role: 'user', content: 'How am I doing?' }, { role: 'assistant', content }]), pendingActionBatches: [] });
  await page.route('**/api/ai/conversation', route => route.fulfill({ json: conversation(1, 'The first answer.') }));
  await signIn(page);
  await page.goto('/');
  await askAi(page).click();
  const chat = page.getByRole('dialog', { name: 'Ask AI', exact: true });
  await expect(chat.getByText('The first answer.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chat).toHaveCount(0);

  await page.unroute('**/api/ai/conversation');
  const answer = await hold(page, '**/api/ai/conversation', () => conversation(2, 'The first answer.', 'Asked on another device.'));
  await askAi(page).click();
  await expect(chat.getByText('The first answer.')).toBeVisible();
  await expect(chat.getByLabel('Message', { exact: true })).toBeEnabled();
  answer();
  await expect(chat.getByText('Asked on another device.')).toBeVisible();
});

test('a long exercise library is all there, and searchable, right after it opens', async ({ page }) => {
  await signIn(page);
  const response = await page.request.get('/api/exercises');
  const catalog = await response.json() as { id: string; slug: string; name: string; aliases: string[] }[];
  const more = Array.from({ length: 150 }, (_, index) => ({ ...catalog[0], id: `00000000-0000-4000-9000-${String(index).padStart(12, '0')}`,
    slug: `made-up-${index}`, name: `Made up lift ${String(index).padStart(3, '0')}`, aliases: [] }));
  await page.route('**/api/exercises', route => route.fulfill({ json: [...catalog, ...more] }));
  await page.goto('/exercises');
  await expect(page.getByRole('button', { name: 'View Made up lift 149 details', exact: true })).toBeAttached();
  await expect(page.locator('.exercise-card')).toHaveCount(catalog.length + more.length);
  await page.getByRole('textbox', { name: 'Search exercises', exact: true }).fill('made up lift 149');
  await expect(page.locator('.exercise-card')).toHaveCount(1);
});
