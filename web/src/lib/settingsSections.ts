/// Settings is a menu whose sections each have their own address, so Back returns to the menu and a
/// reload stays put. vercel.json serves the shell for every `/settings/…` address listed here.
export const SETTINGS_SECTIONS = ['general', 'training', 'gyms', 'weights', 'rest', 'watch', 'connections'] as const;
export type SettingsSectionId = typeof SETTINGS_SECTIONS[number];

export const SETTINGS_PATH = '/settings';

export const settingsPath = (section: SettingsSectionId | null): string => (section ? `${SETTINGS_PATH}/${section}` : SETTINGS_PATH);

export function settingsSectionFromPath(pathname: string): SettingsSectionId | null {
  const name = pathname.startsWith(`${SETTINGS_PATH}/`) ? pathname.slice(SETTINGS_PATH.length + 1).replace(/\/+$/, '') : '';
  return SETTINGS_SECTIONS.find(section => section === name) ?? null;
}

const returnKey = 'workout-settings-return';

/// Connecting another app leaves for its sign-in and comes back to plain `/settings`; the tab
/// remembers which section to reopen, so the result is on screen.
export function rememberSettingsReturn(section: SettingsSectionId): void {
  try { sessionStorage.setItem(returnKey, section); } catch { /* the menu opens instead */ }
}

/// The section a fresh page load should open: the one in the address, the one a connection left
/// from, or the connections when their result is waiting in the query.
export function initialSettingsSection({ pathname, search }: { pathname: string; search: string }): SettingsSectionId | null {
  let returning: string | null = null;
  try {
    returning = sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
  } catch { /* nothing was remembered */ }
  return settingsSectionFromPath(pathname)
    ?? (/[?&](central_error|error|google_health)=/.test(search) ? 'connections' : null)
    ?? SETTINGS_SECTIONS.find(section => section === returning)
    ?? null;
}
