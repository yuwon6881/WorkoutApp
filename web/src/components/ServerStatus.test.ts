import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AppUpdate } from '../app/useAppUpdate';
import { ServerUpdatingContext } from '../lib/viewReadScope';
import { ServerStatus } from './ServerStatus';

const waiting: AppUpdate = { applying: false, apply: vi.fn() };

function bar({ offline = false, saveState = null, updating = false, update = waiting }: {
  offline?: boolean; saveState?: string | null; updating?: boolean; update?: AppUpdate | null;
}) {
  return renderToStaticMarkup(createElement(ServerUpdatingContext.Provider, { value: updating },
    createElement(ServerStatus, { offline, onRetry: async () => undefined, saveState, update })));
}

describe('the top bar’s place for the server and the app update', () => {
  it('offers a waiting version when there is nothing to say about the server', () => {
    expect(bar({})).toContain('aria-label="Update app"');
    expect(bar({})).toContain('App update ready');
    expect(bar({ update: null })).not.toContain('Update');
  });

  it.each([
    ['no connection', { offline: true }, 'Offline'],
    ['a save that failed', { saveState: 'failed' }, 'Not saved'],
    ['a saved copy the server has yet to confirm', { updating: true }, 'Updating']
  ])('gives way to %s', (_, state, word) => {
    expect(bar(state)).toContain(word);
    expect(bar(state)).not.toContain('Update app');
    expect(bar(state)).not.toContain('App update ready');
  });

  it('says so while the browser changes versions', () => {
    const html = bar({ update: { ...waiting, applying: true } });
    expect(html).toContain('aria-label="Updating app"');
    expect(html).toContain('aria-busy="true"');
  });
});
