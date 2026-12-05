import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftExercise } from '../types';
import type { PendingEdit } from '../lib/exerciseBatchEdit';
import type { ChangeField, ReachTarget } from '../lib/exerciseEditScope';
import { ExerciseBatchScopeModal } from './ExerciseBatchScopeModal';

const exercise = (lineId: string, sourceName: string): DraftExercise => ({
  lineId, sourceName, exerciseId: null, notes: null, sets: [], sequenceGroup: '', substitutions: [], restSeconds: 90
});
const target = (label: string, repeat = true): ReachTarget => ({ lineId: label, workoutLineId: label, label, repeat, setsSkipped: false, keptOwn: 0 });
const pendingEdit = (name: string, reach: { block: ReachTarget[]; program: ReachTarget[]; excluded?: string[] }, fields: ChangeField[] = ['rest']): PendingEdit =>
  ({ base: exercise(name, name), edited: exercise(name, name), fields, reach: { excluded: [], ...reach } });
const render = (pending: PendingEdit[]) => renderToStaticMarkup(createElement(ExerciseBatchScopeModal, {
  pending, busy: false, error: null, onConfirm: () => {}, onCancel: () => {}
}));

describe('ExerciseBatchScopeModal', () => {
  it('starts every exercise on this workout only, so saving changes nothing else', () => {
    const repeats = [target('Week 3 · Monday · Squat'), target('Week 5 · Monday · Squat')];
    const markup = render([pendingEdit('Squat', { block: repeats, program: repeats })]);

    expect(markup).toContain('Save changes to 1 exercise');
    expect(markup).toContain('This workout only');
    expect(markup).toContain('Only this workout will be updated.');
    expect(markup).not.toContain('Week 3 · Monday · Squat');
  });

  it('names linked repeats as matching repeats and lists what it leaves unchanged and why', () => {
    const repeats = [target('Week 3 · Monday · Squat')];
    const markup = render([pendingEdit('Squat', {
      block: repeats, program: repeats, excluded: ['Week 1 · Wednesday · Squat: a different workout day']
    }, ['notes', 'rest'])]);

    expect(markup).toContain('Matching repeats in this block · 1');
    expect(markup).toContain('notes, rest timer');
    expect(markup).toContain('Left unchanged · 1');
    expect(markup).toContain('a different workout day');
  });

  it('offers no reach for an exercise that appears only once', () => {
    const markup = render([
      pendingEdit('Squat', { block: [target('Week 2 · Squat', false)], program: [target('Week 2 · Squat', false)] }),
      pendingEdit('Deadlift', { block: [], program: [] })
    ]);
    expect(markup).toContain('Same exercise in this block · 1');
    expect(markup).toContain('rest timer · this workout only');
    expect(markup).toContain('Where to apply the changes to Squat');
    expect(markup).not.toContain('Where to apply the changes to Deadlift');
  });
});
