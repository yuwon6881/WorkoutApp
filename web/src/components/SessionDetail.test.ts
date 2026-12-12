import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SessionDetail } from './SessionDetail';
import type { Preferences, Session } from '../types';

const preferences: Preferences = { unit: 'kg', theme: 'light', restSeconds: 90, restAlerts: false };

const sampleSession: Session = {
  id: 'session-1',
  templateId: 'tpl-1',
  programId: null,
  name: 'Upper A',
  note: '',
  active: false,
  startedAt: '2026-04-10T10:00:00Z',
  finishedAt: '2026-04-10T10:40:00Z',
  revision: 3,
  exercises: [
    {
      id: 'se-1',
      exerciseId: 'ex-bench',
      name: 'Barbell bench press',
      position: 0,
      note: '',
      prescription: [],
      sets: [
        { id: 'set-1', position: 0, reps: 8, weightKg: 80, rir: '2', rpe: 8, warmup: false, done: true }
      ],
      sequenceGroup: '',
      substitutions: [],
      progression: null
    }
  ],
  volumeKg: 640,
  completedSets: 1,
  warmupSets: 0
};

describe('SessionDetail', () => {
  it('shows pending-sync status when the finished workout is waiting to sync on this device', () => {
    const markup = renderToStaticMarkup(createElement(SessionDetail, {
      session: sampleSession,
      preferences,
      justFinished: true,
      syncPending: true,
      onClose: () => undefined
    }));

    expect(markup).toContain('Workout complete');
    expect(markup).toContain('Finished on this device. Waiting to sync.');
    expect(markup).toContain('role="status"');
  });

  it('omits the pending-sync status when the workout is already synced', () => {
    const markup = renderToStaticMarkup(createElement(SessionDetail, {
      session: sampleSession,
      preferences,
      justFinished: true,
      syncPending: false,
      onClose: () => undefined
    }));

    expect(markup).toContain('Workout complete');
    expect(markup).not.toContain('Finished on this device');
  });
});
