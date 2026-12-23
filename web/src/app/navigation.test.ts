import { describe, expect, it } from 'vitest';
import { navCurrent } from './navigation';
import { TAB_PATHS, tabFromPath } from './useTabNavigation';

describe('navigation', () => {
  it('marks only the open destination as the page', () => {
    expect(navCurrent('program', 'program')).toBe('page');
    expect(navCurrent('program', 'overview')).toBeUndefined();
    expect(navCurrent('settings', 'program')).toBeUndefined();
  });

  it('opens each tab from its own address', () => {
    for (const [tab, path] of Object.entries(TAB_PATHS)) expect(tabFromPath(path)).toBe(tab);
    expect(tabFromPath('/settings/connections')).toBe('settings');
    expect(tabFromPath('/nowhere')).toBe('overview');
  });

  it('leads the retired import address to Workouts', () => {
    expect(tabFromPath('/import')).toBe('program');
    expect(tabFromPath('/import/')).toBe('program');
  });
});
