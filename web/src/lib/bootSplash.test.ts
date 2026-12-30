import { describe, expect, it } from 'vitest';
import { bootSplashAge } from './bootSplash';

/** The page's root as the boot shell leaves it. */
const root = (bootedAt: string | undefined, splash: boolean) => ({
  dataset: { bootedAt },
  querySelector: (selector: string) => (splash && selector === ':scope > .app-splash' ? {} : null)
}) as unknown as HTMLElement;

describe('how long the boot shell has shown the launch mark', () => {
  it('counts from when it was drawn', () => {
    expect(bootSplashAge(root('40.5', true), 900.5)).toBe(860);
  });

  it('starts afresh when the mark is not on screen, however long ago the page opened', () => {
    expect(bootSplashAge(root('40', false), 60_000)).toBe(0);
    expect(bootSplashAge(null, 900)).toBe(0);
  });

  it('starts afresh when nothing says when it was drawn', () => {
    expect(bootSplashAge(root(undefined, true), 900)).toBe(0);
  });
});
