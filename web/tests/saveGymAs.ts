import { expect, type Page } from '@playwright/test';

/// Saves the first gym in Settings under a name, which the app confirms with a brief message. The
/// server never hears of it, so the account keeps its gym as it was.
export async function saveGymAs(page: Page, name: string) {
  const view = await (await page.request.get('/api/gyms')).json() as object;
  await page.route(/\/api\/gyms\/[^/]+$/, route => route.request().method() === 'PUT' ? route.fulfill({ json: view }) : route.fallback());
  await page.getByRole('button', { name: /^Edit / }).first().click();
  const editor = page.getByRole('dialog', { name: /^Edit / });
  await editor.getByLabel('Name', { exact: true }).fill(name);
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
}
