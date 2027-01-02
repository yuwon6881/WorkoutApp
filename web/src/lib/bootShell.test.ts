import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = readFileSync(resolve(import.meta.dirname, '../../public/boot-shell.js'), 'utf8');

/** Runs the boot script on a page that holds the build's groups of links, and says which it fetched, in order. */
function fetchedAhead(path: string, stored: Record<string, string>): string[] {
  const fetched: string[] = [];
  const group = (page: string) => ({ cloneNode: () => ({ childNodes: [page] }) });
  const groups: Record<string, object> = Object.fromEntries(['/', '/muscles', 'workout'].map(page => [`[data-page="${page}"]`, group(page)]));
  const parts = { content: { querySelector: (selector: string) => groups[selector] ?? null } };
  const page = {
    getElementById: (id: string) => (id === 'boot-parts' ? parts : null),
    head: { append: (...links: string[]) => fetched.push(...links) }
  };
  const storage = { getItem: (key: string) => stored[key] ?? null };
  new Function('document', 'location', 'localStorage', 'navigator', 'window', script)(
    page, { pathname: path, search: '' }, storage, { onLine: false }, {});
  return fetched;
}

describe('the code the boot script fetches ahead of the app', () => {
  const signedIn = { 'workout-signed-in': '1' };

  it('is that of the page being opened', () => {
    expect(fetchedAhead('/muscles/', signedIn)).toEqual(['/muscles']);
    expect(fetchedAhead('/somewhere-else', signedIn)).toEqual(['/']);
  });

  it('starts with the workout left open, which is drawn over the page', () => {
    expect(fetchedAhead('/muscles', { ...signedIn, 'workout-launch-snapshot-open': '{}' })).toEqual(['workout', '/muscles']);
  });

  it('is nothing for a device nobody is signed in on', () => {
    expect(fetchedAhead('/', { 'workout-launch-snapshot-open': '{}' })).toEqual([]);
  });
});
