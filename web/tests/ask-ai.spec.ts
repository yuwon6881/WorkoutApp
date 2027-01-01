import { test, expect } from '@playwright/test';


const conversationId = '11111111-1111-1111-1111-111111111111';
const batchId = '22222222-2222-2222-2222-222222222222';
const snapshot = { conversationId, conversationVersion: 1, state: null,
  messages: [{ role: 'user', content: 'My previous question' }, { role: 'assistant', content: 'Your saved answer.' }],
  pendingActionBatches: [] };

// A page may still be reading when its test ends; its handler would then fail on a response already gone.
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

for (const theme of ['light', 'dark']) {
  test(`Ask AI layout and retained conversation at every width in ${theme}`, async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/ai/conversation', route => route.fulfill({ json: snapshot }));
    await page.goto('/');
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [320, 390, 640, 768, 1024, 1440, 1920]) await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await page.getByRole('button', { name: 'Ask AI', exact: true }).filter({ visible: true }).last().click();
      const dialog = page.getByRole('dialog', { name: 'Ask AI', exact: true });
      await expect(dialog.getByText('Your saved answer.')).toBeVisible();
      await expect(dialog.getByLabel('Message', { exact: true })).toBeEnabled();
      const message = dialog.getByLabel('Message', { exact: true });
      const centerError = () => message.evaluate(element => {
        const field = element.getBoundingClientRect();
        const box = element.parentElement!.getBoundingClientRect();
        const style = getComputedStyle(element);
        const lineCenter = field.top + parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2;
        return Math.abs(lineCenter - (box.top + box.height / 2));
      });
      expect(await centerError(), 'placeholder is vertically centered').toBeLessThanOrEqual(1);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
      await dialog.getByLabel('Message', { exact: true }).fill('Show my recent history');
      expect(await centerError(), 'single-line message is vertically centered').toBeLessThanOrEqual(1);
      const send = dialog.getByRole('button', { name: 'Send message', exact: true });
      const rect = (await send.boundingBox())!;
      expect(rect.width).toBeGreaterThanOrEqual(44);
      expect(rect.height).toBeGreaterThanOrEqual(44);
      const dialogRect = (await dialog.boundingBox())!;
      expect(rect.y + rect.height).toBeLessThanOrEqual(dialogRect.y + dialogRect.height);
      expect(await send.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return target === el || el.contains(target);
      })).toBeTruthy();
      await send.focus();
      await expect(send).toBeFocused();
      await dialog.screenshot({ path: testInfo.outputPath(`ask-ai-${width}-${theme}.png`) });
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
    });
  });
}

test('Ask AI opens at the top, on one edge, and stays put for the keyboard and the first message', async ({ page }) => {
  await page.route('**/api/ai/conversation*', route => route.fulfill({ json: {
    conversationId: null, conversationVersion: 0, state: null, messages: [], pendingActionBatches: [] } }));
  await page.route('**/api/ai/chat/stream', route => route.fulfill({ contentType: 'text/event-stream',
    body: `event: done\ndata: ${JSON.stringify({ reply: 'Three this week.', actions: [], conversationId, conversationVersion: 1 })}\n\n` }));
  const cdp = await page.context().newCDPSession(page);
  const dialog = page.getByRole('dialog', { name: 'Ask AI', exact: true });
  const box = async (selector: string) => (await dialog.locator(selector).first().boundingBox())!;
  const layout = async () => ({ sheet: (await dialog.boundingBox())!, header: await box('.ai-chat-header'), badge: await box('.ai-chat-badge'),
    intro: await box('.ai-chat-empty-intro h3'), prompts: await box('.ai-chat-prompts'), composer: await box('.ai-chat-composer'), field: await box('.ai-chat-composer-box'),
    sheetScrolls: await dialog.evaluate(el => el.scrollHeight - el.clientHeight), read: await dialog.locator('.ai-chat-log').evaluate(el => el.scrollTop) });
  await page.goto('/');
  // Counts how often the opening screen is put on the page, for one opening at a time.
  await page.evaluate(() => {
    document.body.dataset.shown = '0';
    new MutationObserver(records => { for (const { addedNodes } of records) for (const node of addedNodes) {
      if (node instanceof Element && (node.matches('.ai-chat-empty') || node.querySelector('.ai-chat-empty'))) document.body.dataset.shown = String(Number(document.body.dataset.shown) + 1);
    } }).observe(document.body, { childList: true, subtree: true });
  });
  const timesShown = () => page.evaluate(() => { const shown = Number(document.body.dataset.shown); document.body.dataset.shown = '0'; return shown; });
  // A phone's status bar counts: the sheet may be as tall as the screen less the bar, and no more.
  for (const [width, height, statusBar] of [[320, 568, 20], [373, 812, 47], [430, 932, 59], [768, 1024, 24], [1440, 900, 0]]) await test.step(`${width}x${height}`, async () => {
    await page.setViewportSize({ width, height });
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: statusBar, bottom: 0 } });
    await page.getByRole('button', { name: 'Ask AI', exact: true }).filter({ visible: true }).last().click();
    await expect(dialog.getByRole('button', { name: 'Show my most recent workouts' })).toBeEnabled();
    await page.waitForTimeout(300);
    const open = await layout();
    console.log('LAYOUT', width, height, 'insets', await page.evaluate(() => { const e = document.createElement('div'); e.style.paddingTop = 'env(safe-area-inset-top, 0px)'; document.body.append(e); const v = getComputedStyle(e).paddingTop; e.remove(); return v; }), JSON.stringify(open));
    expect.soft(await timesShown(), 'shown once, not taken away while the conversation is read').toBe(1);
    expect.soft(open.sheetScrolls, 'only the conversation scrolls').toBeLessThanOrEqual(0);
    expect.soft(open.read, 'read from its top, also where it has to scroll').toBe(0);
    const gap = open.intro.y - (open.header.y + open.header.height);
    expect.soft(gap).toBeGreaterThanOrEqual(16);
    expect.soft(gap).toBeLessThanOrEqual(28);
    for (const part of [open.intro, open.prompts, open.field]) expect.soft(Math.abs(part.x - open.badge.x), 'one leading edge').toBeLessThanOrEqual(1);
    expect.soft(Math.abs(open.prompts.x + open.prompts.width - (open.field.x + open.field.width)), 'one trailing edge').toBeLessThanOrEqual(1);
    expect.soft(Math.abs(open.sheet.x + open.sheet.width / 2 - (open.prompts.x + open.prompts.width / 2)), 'centred in the dialog').toBeLessThanOrEqual(1);
    expect.soft(open.composer.y + open.composer.height).toBeLessThanOrEqual(height);

    if (width < 640) {
      // Android shrinks the page for its keyboard: the text holds its place under the header and the field stays in view.
      await page.setViewportSize({ width, height: height - 280 });
      await expect.poll(async () => { const typing = await layout(); return typing.composer.y + typing.composer.height; }).toBeLessThanOrEqual(height - 280);
      const typing = await layout();
      expect.soft(typing.sheetScrolls).toBeLessThanOrEqual(0);
      expect.soft(Math.abs(typing.intro.y - (typing.header.y + typing.header.height) - gap)).toBeLessThanOrEqual(1);
      await page.setViewportSize({ width, height });
    }
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
  });

  await page.getByRole('button', { name: 'Ask AI', exact: true }).filter({ visible: true }).last().click();
  const prompt = dialog.getByRole('button', { name: 'Show my most recent workouts' });
  await expect(prompt).toBeEnabled();
  const before = await layout();
  await prompt.click();
  await expect(dialog.getByText('Three this week.')).toBeVisible();
  expect.soft(await dialog.boundingBox()).toEqual(before.sheet);
  expect.soft(await box('.ai-chat-composer')).toEqual(before.composer);
  expect.soft(Math.abs((await box('.ai-chat-message.user')).y - before.intro.y), 'the first message starts where the text did').toBeLessThanOrEqual(8);
});

test('Ask AI keeps action review until requested and preserves chat when reset fails', async ({ page, context }) => {
  void context;
  let resolutions = 0;
  let chats = 0;
  await page.route('**/api/ai/conversation*', route => route.request().method() === 'DELETE'
    ? route.fulfill({ status: 503, json: { message: 'Reset temporarily unavailable.' } })
    : route.fulfill({ json: snapshot }));
  await page.route('**/api/ai/action-batches/*/resolve', route => {
    resolutions++; return route.fulfill({ status: 204 });
  });
  await page.route('**/api/ai/chat/stream', async route => {
    chats++;
    const request = route.request().postDataJSON();
    expect(request.clientTurnId).toBeTruthy();
    expect(request.history).toEqual([]);
    const response = { reply: 'Open the existing screen to review.', actions: [{ type: 'openHistory', payload: {} }],
      conversationId, conversationVersion: 2, closeChat: true, actionBatch: { batchId, actions: [{ type: 'openHistory', payload: {} }] } };
    await route.fulfill({ contentType: 'text/event-stream',
      body: `event: delta\ndata: {"text":"Provisional text"}\n\nevent: done\ndata: ${JSON.stringify(response)}\n\n` });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Ask AI', exact: true }).last().click();
  const dialog = page.getByRole('dialog', { name: 'Ask AI', exact: true });
  await expect(dialog.getByText('Your saved answer.')).toBeVisible();
  await dialog.getByRole('button', { name: 'New chat', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('could not be reset');
  await expect(dialog.getByText('Your saved answer.')).toBeVisible();
  await dialog.getByLabel('Message', { exact: true }).fill('Open my history');
  await dialog.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(dialog.getByText('Open the existing screen to review.')).toBeVisible();
  await expect(dialog.getByText('Provisional text')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
  expect(resolutions).toBe(0);
  expect(chats).toBe(1);
  await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0);
  expect(resolutions).toBe(1);
});

test('Ask AI opens the Workouts screen without starting a session', async ({ page }) => {
  await page.route('**/api/bootstrap/launch', async route => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), activeWorkout: null } });
  });
  const templateId = '33333333-3333-3333-3333-333333333333';
  let starts = 0;
  const actions = [{ type: 'openAddWorkoutDraft', payload: { templateId } }];
  await page.route('**/api/ai/conversation', route => route.fulfill({ json: {
    ...snapshot, pendingActionBatches: [{ batchId, actions }],
  } }));
  await page.route('**/api/ai/action-batches/*/resolve', route => route.fulfill({ status: 204 }));
  await page.route(`**/api/templates/${templateId}`, route => route.fulfill({ json: {
    id: templateId, name: 'Review day', exercises: [], focus: '', note: '', isRestDay: false,
  } }));
  page.on('request', request => {
    // The background prepare plans an offline copy; it never opens a session.
    if (request.method() === 'POST' && /\/api\/workouts(?:[/?]|$)/.test(request.url()) && !request.url().includes('/api/workouts/prepare/')) starts++;
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Ask AI', exact: true }).last().click();
  const chat = page.getByRole('dialog', { name: 'Ask AI', exact: true });
  await expect(chat.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
  expect(starts).toBe(0);
  await expect(chat.getByText('View workouts', { exact: true })).toBeVisible();
  await chat.getByRole('button', { name: 'Open', exact: true }).click();
  // Opening a proposed workout only shows the Workouts screen; a session starts from its Start button.
  await expect(page.getByRole('heading', { name: 'Workouts', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/workouts$/);
  await expect(page.getByRole('dialog', { name: 'Start Review day?', exact: true })).toHaveCount(0);
  expect(starts).toBe(0);
});
