import type { LoggedSet, Session, SessionExercise, Unit } from '../types';
import { showExerciseWeight } from './weightBasis';
import { findNextStep } from './restRules';
import { getSupersetGroup } from './supersets';
import { nextPendingSet, setNumberLabel } from './workoutDraft';
import { showSetDuration } from './setDuration';
import { loadEntryFor } from './resistanceVariant';

/// The weight of a set as it is said aloud: "60 kg", "+10 kg", "20 kg assist", "BW". Null when unknown.
export function loadSummary(exercise: Pick<SessionExercise, 'name' | 'loadModel' | 'weightBasis'>, weightKg: number | null, unit: Unit): string | null {
  const entry = loadEntryFor(exercise);
  if (entry === 'bodyweight') return 'BW';
  if (weightKg == null || entry === 'none') return null;
  const weight = showExerciseWeight(weightKg, unit, exercise);
  return entry === 'added' ? `+${weight}` : entry === 'assistance' ? `${weight} assist` : weight;
}

// "60 kg × 8", "+10 kg × 6", "20 kg assist × 8", "BW × 12", or just the reps when the load is still unknown.
export function setSummary(
  exercise: Pick<SessionExercise, 'name' | 'loadModel' | 'weightBasis'>,
  set: Pick<LoggedSet, 'weightKg' | 'reps' | 'durationSeconds'>,
  unit: Unit
): string {
  const load = loadSummary(exercise, set.weightKg, unit);
  if (set.durationSeconds != null) return [load, showSetDuration(set.durationSeconds)].filter(Boolean).join(' · ');
  if (set.reps === null) return load ?? '';
  return load ? `${load} × ${set.reps}` : `${set.reps} reps`;
}

// A workout opens on the first exercise with a set still to log, or the first one when all are done.
export function firstOpenExercise(session: Session): number {
  const open = session.exercises.findIndex(exercise => exercise.sets.some(set => !set.done));
  return open >= 0 ? open : 0;
}

export type AdvanceOptions = { nextExercise: boolean; supersetPartner: boolean };

// After a set is logged, the view moves on when the next step belongs to another exercise: the
// partner in a superset after every set, which is the one move made with sets still to log, or
// the next exercise once this one (and, in a superset, every partner) is complete. Each kind of
// move is its own device setting, so a lifter can keep one without the other.
export function advanceTarget(
  draft: Session,
  exerciseIndex: number,
  setIndex: number,
  options: AdvanceOptions = { nextExercise: true, supersetPartner: true }
): number | null {
  const step = findNextStep(draft.exercises, exerciseIndex, setIndex);
  if (!step) return null;
  const target = draft.exercises.findIndex(exercise => exercise.id === step.exercise.id);
  if (target < 0 || target === exerciseIndex) return null;
  const group = getSupersetGroup(draft.exercises[exerciseIndex].sequenceGroup);
  const partner = Boolean(group) && getSupersetGroup(step.exercise.sequenceGroup) === group;
  if (partner) return options.supersetPartner ? target : null;
  const block = group
    ? draft.exercises.filter(exercise => getSupersetGroup(exercise.sequenceGroup) === group)
    : [draft.exercises[exerciseIndex]];
  if (block.some(exercise => nextPendingSet(exercise) >= 0)) return null;
  return options.nextExercise ? target : null;
}

export type NextUp = {
  exerciseId: string;
  setId: string;
  name: string;
  /** It belongs to the exercise asked about, whose name is already on screen. */
  here: boolean;
  /** "set 2 · 60 kg × 8", or "warm-up 1 · 40 kg × 8". */
  detail: string;
};

// What the rest leads into, shown with the countdown so the next plate change can start early.
export function nextUpSet(draft: Session, exerciseIndex: number, unit: Unit): NextUp | null {
  const exercise = draft.exercises[exerciseIndex];
  const pending = nextPendingSet(exercise);
  let target = pending >= 0 ? { exercise, setIndex: pending } : null;
  if (!target) {
    const next = draft.exercises.findIndex((item, index) => index > exerciseIndex && nextPendingSet(item) >= 0);
    const fallback = next >= 0 ? next : draft.exercises.findIndex(item => nextPendingSet(item) >= 0);
    if (fallback < 0) return null;
    target = { exercise: draft.exercises[fallback], setIndex: nextPendingSet(draft.exercises[fallback]) };
  }
  const { label, warmup } = setNumberLabel(target.exercise, target.setIndex);
  const set = target.exercise.sets[target.setIndex];
  const summary = setSummary(target.exercise, set, unit);
  return {
    exerciseId: target.exercise.id,
    setId: set.id,
    name: target.exercise.name,
    here: target.exercise === exercise,
    detail: `${warmup ? `warm-up ${label.slice(1)}` : `set ${label}`}${summary ? ` · ${summary}` : ''}`
  };
}

export function nextUpText(draft: Session, exerciseIndex: number, unit: Unit): string | null {
  const next = nextUpSet(draft, exerciseIndex, unit);
  return next && `${next.name} · ${next.detail}`;
}

export { loggedWorkingShare } from './workoutShare';
