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
      sync: { kind: 'waiting' },
      onClose: () => undefined
    }));

    expect(markup).toContain('Workout complete');
    expect(markup).toContain('Finished on this device. Waiting to sync.');
    expect(markup).toContain('role="status"');
  });

  it('says a finish the server failed to take is being retried', () => {
    const markup = renderToStaticMarkup(createElement(SessionDetail, {
      session: sampleSession,
      preferences,
      justFinished: true,
      sync: { kind: 'retrying' },
      onClose: () => undefined
    }));

    expect(markup).toContain('Finished on this device. The server did not answer; trying again.');
  });

  it('names a refused finish and offers to open the workout to review it', () => {
    const markup = renderToStaticMarkup(createElement(SessionDetail, {
      session: sampleSession,
      preferences,
      justFinished: true,
      sync: { kind: 'failed', message: 'A set is missing its reps.' },
      onReviewSync: () => undefined,
      onClose: () => undefined
    }));

    expect(markup).toContain('<strong>Not saved yet</strong>');
    expect(markup).toContain('A set is missing its reps.');
    expect(markup).toContain('Open workout');
    expect(markup).toContain('role="alert"');
  });

  it('omits the pending-sync status when the workout is already synced', () => {
    const markup = renderToStaticMarkup(createElement(SessionDetail, {
      session: sampleSession,
      preferences,
      justFinished: true,
      sync: null,
      onClose: () => undefined
    }));

    expect(markup).toContain('Workout complete');
    expect(markup).not.toContain('Finished on this device');
  });
});
