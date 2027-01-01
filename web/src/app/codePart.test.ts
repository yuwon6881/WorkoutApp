import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodePart, partComponent } from './codePart';

type Page = { Page: (props: { name: string }) => string };
const page: Page = { Page: ({ name }) => `Page for ${name}` };

describe('CodePart', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('draws the page in the first render once its code is here, and the placeholder before that', async () => {
    const part = new CodePart(async () => page);
    const Part = partComponent(part, module => module.Page);
    const draw = () => renderToStaticMarkup(createElement(Part, { name: 'Ada', placeholder: 'Loading' }));
    expect(draw()).toBe('Loading');
    await part.load();
    expect(draw()).toBe('Page for Ada');
  });

  it('fetches once however often it is asked, and tells whoever is waiting', async () => {
    const fetchPage = vi.fn(async () => page);
    const part = new CodePart(fetchPage);
    const arrived = vi.fn();
    const stop = part.subscribe(arrived);
    await Promise.all([part.load(), part.load()]);
    await part.load();
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(arrived).toHaveBeenCalledTimes(1);
    stop();
    expect(part.read()).toBe(page);
  });

  it('asks again after a download that failed', async () => {
    const fetchPage = vi.fn(async () => page).mockRejectedValueOnce(new Error('offline'));
    const part = new CodePart(fetchPage);
    await expect(part.load()).rejects.toThrow('offline');
    expect(part.read()).toBeUndefined();
    await expect(part.load()).resolves.toBe(page);
  });

  it('gives a built file that failed a new address, since the browser remembers the failure', async () => {
    vi.stubGlobal('location', { href: 'https://app.test/exercises', origin: 'https://app.test' });
    const fetchPage = vi.fn(async (): Promise<Page> => { throw new Error('Failed to fetch dynamically imported module: https://app.test/assets/Exercises-1a2b.js'); });
    const again = vi.fn(async (_href: string): Promise<unknown> => page).mockRejectedValueOnce(new Error('still offline'));
    const part = new CodePart(fetchPage, again);
    await expect(part.load()).rejects.toThrow('Failed to fetch');
    await expect(part.load()).rejects.toThrow('still offline');
    await expect(part.load()).resolves.toBe(page);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(again.mock.calls.map(([href]) => href)).toEqual(
      ['https://app.test/assets/Exercises-1a2b.js?retry=1', 'https://app.test/assets/Exercises-1a2b.js?retry=2']);
  });
});
