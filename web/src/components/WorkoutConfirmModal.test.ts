import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkoutConfirmModal } from './WorkoutConfirmModal';
import type { FinishPlanUpdate } from './useFinishPlanUpdate';

const idlePlanUpdate: FinishPlanUpdate = {
  status: 'idle',
  summary: null,
  selected: {},
  select: () => undefined,
  conflicts: [],
  error: '',
  retry: () => undefined,
  input: undefined,
  apply: async () => true
};

function renderModal(overrides: Partial<Parameters<typeof WorkoutConfirmModal>[0]> = {}) {
  return renderToStaticMarkup(createElement(WorkoutConfirmModal, {
    confirm: 'finish',
    done: 2,
    unlogged: 1,
    busy: false,
    discardDisabled: false,
    planUpdate: idlePlanUpdate,
    unplanned: true,
    onClose: () => undefined,
    onFinish: () => undefined,
    onRequestDiscard: () => undefined,
    onDiscard: () => undefined,
    onRestore: () => undefined,
    ...overrides
  }));
}

describe('WorkoutConfirmModal', () => {
  it('disables Discard instead when discarding is unavailable offline', () => {
    const offline = renderModal({ discardDisabled: true });
    expect(offline).toMatch(/<button[^>]*disabled=""[^>]*>Discard instead<\/button>/);

    const online = renderModal({ discardDisabled: false });
    expect(online).toContain('>Discard instead</button>');
    expect(online).not.toMatch(/<button[^>]*disabled=""[^>]*>Discard instead<\/button>/);
  });

  it('disables Discard workout in discard mode when discarding is unavailable offline', () => {
    const offline = renderModal({ confirm: 'discard', discardDisabled: true });
    expect(offline).toMatch(/<button[^>]*disabled=""[^>]*>Discard workout<\/button>/);
  });
});
