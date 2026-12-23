import { expect, test, type Page } from '@playwright/test';
import { signIn } from './signIn';

test.use({ serviceWorkers: 'block' });

/// Notes every fading copy a closed dialog leaves behind, as it is added.
async function watchExits(page: Page) {
  await page.evaluate(() => {
    const seen: unknown[] = [];
    Object.assign(window, { seenExits: seen });
    new MutationObserver(changes => {
      for (const node of changes.flatMap(change => [...change.addedNodes])) {
        if (!(node instanceof HTMLElement) || !node.classList.contains('modal-exit')) continue;
        seen.push({ hidden: node.getAttribute('aria-hidden'), inert: node.inert, scrim: Boolean(node.querySelector('.modal-exit-scrim')),
          title: node.querySelector('h2')?.textContent, step: [...node.querySelectorAll('input')].map(field => field.value).find(Boolean),
          named: node.querySelectorAll('dialog, [name]').length });
      }
    }).observe(document.body, { childList: true });
  });
}
const exits = (page: Page) => page.evaluate(() => (window as unknown as { seenExits: unknown[] }).seenExits);

test('a closed dialog fades as a copy nobody can reach, and is instant with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await signIn(page);
  await page.goto('/settings/weights');
  const edit = page.getByRole('button', { name: 'Edit Dumbbell weights', exact: true });
  const editor = page.getByRole('dialog', { name: 'Dumbbell weights', exact: true });
  await edit.click();
  await editor.getByRole('textbox', { name: /^Weight increase/ }).fill('1.25');
  await watchExits(page);
  await page.keyboard.press('Escape');
  // The dialog itself is gone at once: focus is back where it came from while the copy fades.
  await expect(editor).toHaveCount(0);
  await expect(edit).toBeFocused();
  expect(await exits(page)).toEqual([{ hidden: 'true', inert: true, scrim: true, title: 'Dumbbell weights', step: '1.25', named: 0 }]);
  await expect(page.locator('.modal-exit')).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await edit.click();
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(edit).toBeFocused();
  expect(await exits(page)).toHaveLength(1);
});
