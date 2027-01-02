import { useEffect, useState } from 'react';
import type { LoggedSet, Session, Unit } from '../types';
import { haptic } from '../lib/platform';
import { checkLivePr, formatLivePr, isSameLift } from '../lib/livePr';
import { advanceTarget, type AdvanceOptions } from '../lib/workoutLogging';
import { withSessionSystemLoads } from '../lib/workoutSystemLoads';
import type { Celebration } from './WorkoutCelebration';

const CELEBRATION_MS = 4500;

/// What happens the moment a set is logged: a pulse the lifter can feel (stronger once the
/// exercise is complete), a personal-best note when the set beats every finished session, and a
/// move to the next exercise, or the superset partner, when the next step is elsewhere
/// (useHeldTurn.ts lets the tick be seen first).
export function useAfterLog({ unit, advance, onAdvance }: {
  unit: Unit;
  /** Which moves happen by themselves; both are on unless a device setting turns one off. */
  advance?: AdvanceOptions;
  onAdvance: (exerciseIndex: number) => void;
}) {
  const [celebration, setCelebration] = useState<Celebration | null>(null);

  useEffect(() => {
    if (!celebration) return;
    const timer = setTimeout(() => setCelebration(null), CELEBRATION_MS);
    return () => clearTimeout(timer);
  }, [celebration]);

  /// `patch` is what the tick itself wrote: a running timer's time is not in the draft yet.
  function afterLog(draft: Session, exerciseIndex: number, setIndex: number, patch: Partial<LoggedSet> = {}) {
    const logged = withSessionSystemLoads({
      ...draft,
      exercises: draft.exercises.map((item, i) => i !== exerciseIndex ? item : {
        ...item, sets: item.sets.map((row, j) => j === setIndex ? { ...row, ...patch, done: true } : row)
      })
    });
    const exercise = logged.exercises[exerciseIndex];
    const sameLift = logged.exercises.filter((item, i) => i !== exerciseIndex && isSameLift(item, exercise));
    const pr = checkLivePr(exercise, setIndex, sameLift);
    if (pr !== null) setCelebration({ id: Date.now(), ...formatLivePr(exercise, exercise.sets[setIndex], pr, unit) });
    haptic(pr !== null || exercise.sets.every(set => set.done) ? 'success' : 'log');
    const target = advanceTarget(logged, exerciseIndex, setIndex, advance);
    if (target !== null) onAdvance(target);
    return target;
  }

  return { celebration, afterLog, dismissCelebration: () => setCelebration(null) };
}
