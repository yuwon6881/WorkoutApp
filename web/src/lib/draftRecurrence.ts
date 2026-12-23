import type { DraftExercise, DraftWorkout, ProgramDraft } from '../types';
import { writtenMovementKey } from './draftExerciseSwap';

/// Which other occurrences an edit to one program exercise may reach, read the way the finish
/// review reads them (`WorkoutService.FinishChoices`): a day's repeat group names the recurring
/// workout day and an exercise's repeat role names its job on that day. Movement name alone only
/// links rows when the program has not linked them, and never across two different linked days.
export type DraftTarget = {
  workout: DraftWorkout;
  exercise: DraftExercise;
  /// A confirmed repeat: same day group, the same role held once on each day, same movement.
  repeat: boolean;
};

export type DraftExclusion = { workout: DraftWorkout; exercise: DraftExercise; reason: string };

export type DraftResolution = { home: DraftWorkout; targets: DraftTarget[]; excluded: DraftExclusion[] };

const text = (value: string | null | undefined) => (value ?? '').trim();
const roleCount = (workout: DraftWorkout, role: string) => workout.exercises.filter(item => text(item.repeatRole) === role).length;

export const workoutLabel = (workout: DraftWorkout) => `Week ${workout.week} · ${workout.name || 'Untitled day'}`;

export function locateDraftExercise(draft: ProgramDraft, lineId: string): { workout: DraftWorkout; exercise: DraftExercise } | undefined {
  for (const workout of draft.workouts) {
    const exercise = workout.exercises.find(item => item.lineId === lineId);
    if (exercise) return { workout, exercise };
  }
  return undefined;
}

type Verdict = { kind: 'repeat' | 'movement' } | { kind: 'excluded'; reason: string } | null;

function judge(home: DraftWorkout, base: DraftExercise, workout: DraftWorkout, exercise: DraftExercise): Verdict {
  const sameMovement = writtenMovementKey(exercise) === writtenMovementKey(base);
  const sourceGroup = text(home.repeatGroup);
  const targetGroup = text(workout.repeatGroup);
  if (!sourceGroup || !targetGroup) return sameMovement ? { kind: 'movement' } : null;
  if (sourceGroup !== targetGroup) return sameMovement ? { kind: 'excluded', reason: 'a different workout day' } : null;
  const role = text(base.repeatRole);
  const targetRole = text(exercise.repeatRole);
  if (!role) return sameMovement ? { kind: 'movement' } : null;
  if (targetRole !== role) return sameMovement
    ? { kind: 'excluded', reason: targetRole ? 'a different job on this day' : 'not linked to this exercise' }
    : null;
  // Matching labels on a different movement are an intentional swap or a mislabelled source;
  // either way the change must not travel there without the lifter asking for that day.
  if (!sameMovement) return { kind: 'excluded', reason: 'a different exercise with the same label' };
  if (roleCount(home, role) !== 1 || roleCount(workout, role) !== 1) return { kind: 'excluded', reason: 'the same label appears twice on one day' };
  return { kind: 'repeat' };
}

/// Every other occurrence the scope can reach, plus the same-movement rows it deliberately leaves
/// alone and why. Rest days and frozen (already passed) days are never reached.
export function resolveDraftTargets(
  draft: ProgramDraft,
  base: DraftExercise,
  scope: 'block' | 'program',
  frozenDayIds?: ReadonlySet<string>
): DraftResolution | undefined {
  const located = locateDraftExercise(draft, base.lineId);
  if (!located) return undefined;
  const home = located.workout;
  const block = home.blockId ?? home.block ?? '';
  const targets: DraftTarget[] = [];
  const excluded: DraftExclusion[] = [];
  for (const workout of draft.workouts) {
    if (workout.isRestDay || frozenDayIds?.has(workout.lineId)) continue;
    if (scope === 'block' && (workout.blockId ?? workout.block ?? '') !== block) continue;
    for (const exercise of workout.exercises) {
      if (exercise.lineId === base.lineId) continue;
      const verdict = judge(home, base, workout, exercise);
      if (!verdict) continue;
      if (verdict.kind === 'excluded') excluded.push({ workout, exercise, reason: verdict.reason });
      else targets.push({ workout, exercise, repeat: verdict.kind === 'repeat' });
    }
  }
  return { home, targets, excluded };
}
