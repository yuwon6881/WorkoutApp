import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AppState } from '../app/useApp';
import type { QueueStatus } from '../lib/queue';
import { ShellBanners } from './ShellBanners';

const refused: QueueStatus = { state: 'failed', message: 'This saved workout is too old to sync.', pending: 1, status: 410 };
const busy: QueueStatus = { state: 'failed', message: 'The service is busy.', pending: 1, status: 503 };
const lost: QueueStatus = { state: 'offline', message: 'Can\'t reach the server.', pending: 1 };

function cards(app: Partial<AppState>, finish: { pending?: boolean; shown?: boolean } = {}) {
  return renderToStaticMarkup(createElement(ShellBanners, {
    app: { data: null, recovery: null, preferencePending: false, resourceError: '', offline: false, loading: false, reload: vi.fn(), ...app } as unknown as AppState,
    inSettings: false, finishPending: finish.pending ?? false, finishShown: finish.shown ?? false,
    actionError: '', onDismissAction: vi.fn(), onReviewWorkout: vi.fn(), onRetryView: vi.fn()
  }));
}

describe('ShellBanners', () => {
  it('shows no card for a server that cannot be reached', () => {
    expect(cards({ status: lost, offline: true, resourceError: 'Can\'t reach the server.' })).toBe('');
  });

  it('shows what the server refused', () => {
    expect(cards({ status: refused })).toContain('too old to sync');
    expect(cards({ status: busy })).toContain('The service is busy.');
  });

  it('leaves a finish that is sent again by itself without a card', () => {
    expect(cards({ status: busy }, { pending: true })).toBe('');
  });

  it('says a refused finish once: on Overview its own card does', () => {
    expect(cards({ status: refused }, { pending: true })).toContain('too old to sync');
    expect(cards({ status: refused }, { pending: true, shown: true })).toBe('');
  });
});
