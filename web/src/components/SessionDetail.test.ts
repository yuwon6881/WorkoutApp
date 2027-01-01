import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { sessionOutline } from '../lib/sessionDetailLoad';
import { SessionDetail } from './SessionDetail';
import type { Exercise, Preferences, Session } from '../types';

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
  it('opens a calendar day on its name and date, with every figure still to come', () => {
    const markup = renderToStaticMarkup(createElement(SessionDetail, {
      session: sessionOutline({ id: 'session-1', name: 'Upper A', status: 'completed', date: '2026-04-10', workingSets: 12, trainingMinutes: 40 }),
      preferences,
      onClose: () => undefined
    }));
    expect(markup).toContain('Upper A');
    expect(markup).toContain('Fri, Apr 10</p>');
    expect(markup.match(/session-summary-unread/g)).toHaveLength(3);
    expect(markup).toContain('Loading muscles worked');
    expect(markup).not.toContain('1 min');
  });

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

    expect(markup).toContain('Finished on this device. Trying to sync again.');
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

  it('reads as the preview does: its figures beside the body, and the sets it logged on muscles that can be pressed', () => {
    const library = [{ id: 'ex-bench', slug: 'bench', name: 'Barbell bench press', muscle: 'Chest', secondaryMuscles: ['Triceps'], equipment: 'Barbell', aliases: [], loadStepKg: 2.5 }] as Exercise[];
    const render = (props: Partial<Parameters<typeof SessionDetail>[0]>) => renderToStaticMarkup(createElement(SessionDetail, {
      session: sampleSession, preferences, exercises: library, onClose: () => undefined, ...props
    }));
    const markup = render({});
    const places = ['class="day-muscles-plan"', 'session-summary-stats', 'class="workout-figure', 'class="day-muscles-key"', 'class="session-exercises"'].map(part => markup.indexOf(part));
    expect(places.every(place => place >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((left, right) => left - right));
    expect(markup).toMatch(/<button[^>]*aria-label="Chest, 1 logged set"/);
    expect(markup).not.toContain('planned');

    // The muscles wait for the library that decides them; a workout with nothing logged has none to wait for.
    expect(render({ catalogLoading: true })).toContain('aria-label="Loading muscles worked"');
    const empty = render({ catalogLoading: true, session: { ...sampleSession, exercises: [], completedSets: 0, volumeKg: null } });
    expect(empty).not.toContain('Loading muscles worked');
    expect(empty).toContain('session-summary-stats');
  });
});
