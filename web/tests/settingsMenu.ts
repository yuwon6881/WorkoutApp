import type { Page } from '@playwright/test';

type SettingsLabel = 'General' | 'Training' | 'Gyms' | 'Equipment weights' | 'Rest timer' | 'Wear OS' | 'Connected apps';

/// Opens Settings on its menu. A smaller screen shows the menu alone, so an open section is left first.
export async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('navigation', { name: 'Settings sections' }).waitFor();
}

/// Opens one Settings section from the menu, the way a person reaches it at every width.
export async function openSettingsSection(page: Page, label: SettingsLabel) {
  const menu = page.getByRole('navigation', { name: 'Settings sections' });
  if (!await menu.isVisible()) await openSettings(page);
  await menu.getByRole('button', { name: label, exact: true }).click();
}

/// Switches the app's theme through Settings and leaves General open.
export async function chooseTheme(page: Page, theme: string) {
  await openSettings(page);
  await openSettingsSection(page, 'General');
  await page.getByRole('group', { name: 'Appearance', exact: true })
    .getByRole('button', { name: theme === 'dark' ? 'Dark' : 'Light', exact: true }).click();
}
