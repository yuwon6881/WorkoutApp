import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_SECTIONS, initialSettingsSection, rememberSettingsReturn, settingsPath, settingsSectionFromPath } from './settingsSections';

const at = (pathname: string, search = '') => ({ pathname, search });

describe('settings addresses', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key)
    });
    return () => vi.unstubAllGlobals();
  });

  it('gives every section an address that reads back to it', () => {
    for (const section of SETTINGS_SECTIONS) expect(settingsSectionFromPath(settingsPath(section))).toBe(section);
    expect(settingsPath(null)).toBe('/settings');
    expect(settingsSectionFromPath('/settings/weights/')).toBe('weights');
    for (const path of ['/settings', '/settings/', '/settings/unknown', '/workouts']) expect(settingsSectionFromPath(path)).toBeNull();
  });

  it('is served the app at every one of them, so a reload stays put', () => {
    const { routes } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { routes: { src?: string; dest?: string }[] };
    const shell = routes.filter(route => route.dest === '/index.html').map(route => new RegExp(`^${route.src}$`));
    for (const section of [null, ...SETTINGS_SECTIONS]) expect(shell.some(route => route.test(settingsPath(section))), settingsPath(section)).toBe(true);
    expect(shell.some(route => route.test('/settings/general/more'))).toBe(false);
  });

  it('reopens the section a connection left from, once', () => {
    rememberSettingsReturn('watch');
    expect(initialSettingsSection(at('/settings'))).toBe('watch');
    expect(initialSettingsSection(at('/settings'))).toBeNull();
  });

  it('puts the address first and a waiting connection result before the menu', () => {
    rememberSettingsReturn('watch');
    expect(initialSettingsSection(at('/settings/rest'))).toBe('rest');
    expect(initialSettingsSection(at('/settings', '?google_health=connected'))).toBe('connections');
    expect(initialSettingsSection(at('/settings', '?ref=x'))).toBeNull();
  });
});
