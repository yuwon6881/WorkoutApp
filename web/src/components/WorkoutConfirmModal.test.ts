import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkoutConfirmModal } from './WorkoutConfirmModal';
import type { FinishPlanUpdate } from './useFinishPlanUpdate';
import type { Session } from '../types';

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

const session = {
  id: 'open', name: 'Upper A', active: true, revision: 1, note: '', exercises: [],
  startedAt: '2026-12-20T08:00:00Z', finishedAt: null, pausedAt: '2026-12-20T08:42:00Z', pausedSeconds: 0,
  volumeKg: 1240, completedSets: 2, warmupSets: 0
} as unknown as Session;

function renderModal(overrides: Partial<Parameters<typeof WorkoutConfirmModal>[0]> = {}) {
  return renderToStaticMarkup(createElement(WorkoutConfirmModal, {
    confirm: 'finish',
    session,
    unit: 'kg',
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
  it('sums up what will be saved and says how many sets are left out', () => {
    const html = renderModal({ unplanned: false });
    expect(html).toContain('<dt>Duration</dt>');
    expect(html).toContain('<dt>Working sets</dt><dd><span class="figure">2</span></dd>');
    expect(html).toContain('1,240 kg');
    expect(html).toContain('1 unlogged set will be left out.');
    expect(renderModal({ unlogged: 0 })).toContain('Every planned set is logged.');
  });

  it('leaves out a volume that is not known yet instead of showing none lifted', () => {
    expect(renderModal({ session: { ...session, volumeKg: null } })).not.toContain('Volume');
  });

  it('says what discarding removes, and shows no figures when nothing is logged', () => {
    expect(renderModal({ confirm: 'discard' })).toContain('Your 2 logged sets will be removed.');
    const empty = renderModal({ confirm: 'discard', done: 0 });
    expect(empty).toContain('Nothing is logged yet.');
    expect(empty).not.toContain('figure-row');
  });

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
