import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Session, SessionExercise } from '../types';
import { WorkoutActiveExercise } from './WorkoutActiveExercise';

const exercise: SessionExercise = {
  id: 'row', exerciseId: 'row-id', name: 'Barbell Row', position: 0, note: '',
  prescription: [], sets: [], sequenceGroup: '', substitutions: [], progression: null
};

function render(current: SessionExercise, onOpenExercise?: (id: string) => void, others: SessionExercise[] = []) {
  const draft = { id: 'session', name: 'Pull', exercises: [current, ...others] } as unknown as Session;
  return renderToStaticMarkup(createElement(WorkoutActiveExercise, {
    exercise: current, index: 0, unit: 'kg', draft, exercises: [],
    change: () => undefined, onSaveExerciseNote: async () => true, editSet: () => undefined, toggle: () => undefined,
    online: true, onSwap: async () => undefined, onRemoveExercise: () => undefined, onOpenExercise
  }));
}

describe('WorkoutActiveExercise', () => {
  it('offers the library progress of a catalog exercise from the workout', () => {
    expect(render(exercise, () => undefined)).toContain('aria-label="Barbell Row progress and history"');
  });

  it('offers no progress for an exercise outside the library, or without a way to open it', () => {
    expect(render({ ...exercise, exerciseId: null }, () => undefined)).not.toContain('progress and history');
    expect(render(exercise)).not.toContain('progress and history');
  });

  it('keeps a superset editable during the workout and names the partner', () => {
    const curl = { ...exercise, id: 'curl', exerciseId: 'curl-id', name: 'Curl', sequenceGroup: 'A2' };
    const html = render({ ...exercise, sequenceGroup: 'A1' }, undefined, [curl]);
    expect(html).toMatch(/<button[^>]*aria-label="Edit superset A\. With Curl"/);
  });

  it('renders Done column header text in the set table head', () => {
    expect(render(exercise)).toContain('<span class="col-log">Done</span>');
  });

  it('hides prescribed percentage and timed targets in a blank workout', () => {
    const timed: SessionExercise = {
      ...exercise,
      name: 'Plank',
      trackingMode: 'duration',
      prescription: [{ repMin: 45, repMax: 45, repsText: '45 sec', loadText: '75%', targetRpe: null, restSeconds: null, tempo: null, notes: null, restText: null, rir: null, warmup: false, repsSource: 'userEdited', rpeSource: 'userEdited', restSource: 'userEdited', resistanceMode: 'bodyweight' }],
      sets: [{ id: 's1', position: 0, weightKg: null, reps: null, durationSeconds: null, rpe: null, done: false, warmup: false, resistanceMode: 'bodyweight' }]
    };
    const blankDraft = { id: 'session', templateId: null, programId: null, name: 'Morning workout', exercises: [timed] } as unknown as Session;
    const html = renderToStaticMarkup(createElement(WorkoutActiveExercise, {
      exercise: timed, index: 0, unit: 'kg', draft: blankDraft, exercises: [],
      change: () => undefined, onSaveExerciseNote: async () => true, editSet: () => undefined, toggle: () => undefined,
      online: true, onSwap: async () => undefined, onRemoveExercise: () => undefined
    }));
    expect(html).not.toContain('75%');
    expect(html).not.toContain('placeholder="0:45"');
  });
});
