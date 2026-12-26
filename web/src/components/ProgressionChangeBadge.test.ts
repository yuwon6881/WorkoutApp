import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Minus, Plus, Repeat, TrendingDown, TrendingUp } from 'lucide-react';
import type { SessionExercise } from '../types';
import { describeProgressionChange, ProgressionChangeBadge } from './ProgressionChangeBadge';

describe('describeProgressionChange', () => {
  it('shows a rep change with its icon as the only sign', () => {
    expect(describeProgressionChange({ kind: 'reps-up', deltaReps: 1 }, 'kg')).toMatchObject({ icon: Plus, text: '1 rep', spoken: 'add 1 rep' });
    expect(describeProgressionChange({ kind: 'reps-down', deltaReps: 2 }, 'kg')).toMatchObject({ icon: Minus, text: '2 reps', spoken: '2 fewer reps' });
  });

  it('pairs a load change trend arrow with a signed amount', () => {
    expect(describeProgressionChange({ kind: 'load-up', deltaKg: 2.5 }, 'kg')).toMatchObject({ icon: TrendingUp, text: '+2.5 kg' });
    expect(describeProgressionChange({ kind: 'load-down', deltaKg: 5 }, 'kg')).toMatchObject({ icon: TrendingDown, text: '−5 kg' });
  });

  it('never repeats a sign the icon already shows', () => {
    for (const change of [{ kind: 'reps-up', deltaReps: 3 }, { kind: 'reps-down', deltaReps: 1 }] as const)
      expect(describeProgressionChange(change, 'kg').text).toMatch(/^\d/);
    expect(describeProgressionChange({ kind: 'repeat' }, 'kg')).toMatchObject({ icon: Repeat, text: 'Repeat' });
  });

  it('renders less and more assistance for external assisted machines', () => {
    const exercise = (previousLoadKg: number, suggestedLoadKg: number): SessionExercise => ({
      id: 'ex', exerciseId: 'dip', name: 'Assisted Dip Machine', position: 0, note: '', sequenceGroup: '',
      substitutions: [], progression: null, loadModel: 'external', prescription: [],
      sets: [{
        id: 's1', position: 0, weightKg: suggestedLoadKg, reps: 8, rpe: 8, rir: '2', done: false, warmup: false,
        resistanceMode: 'external',
        suggestion: {
          suggestedLoadKg, suggestedReps: 8, reason: 'Adjusted.', sourceSessionId: null, sourceDate: null,
          progressionMode: 'normal', nutritionContextRevision: null, isBodyweightAdjustment: false,
          suggestedSystemLoadKg: null, resistanceMode: 'external', previousLoadKg, previousReps: 12
        }
      }]
    });

    const less = renderToStaticMarkup(createElement(ProgressionChangeBadge, { exercise: exercise(40, 35), unit: 'kg' }));
    expect(less).toContain('progression-up');
    expect(less).toContain('−5 kg assist');
    expect(less).toContain('5 kg less assistance');

    const more = renderToStaticMarkup(createElement(ProgressionChangeBadge, { exercise: exercise(35, 40), unit: 'kg' }));
    expect(more).toContain('progression-down');
    expect(more).toContain('+5 kg assist');
    expect(more).toContain('5 kg more assistance');
  });
});
