import type { CustomExerciseCreated, DraftExercise, DraftSet, Exercise } from '../types';
import { demoUrlForName } from './demoLinks';
import { MAX_SUBSTITUTIONS } from './validation';
import { resistanceModeFor } from './resistanceVariant';
import { settleMovementQuestion } from './importUncertaintySettle';

const key = (name: string) => name.trim().toLocaleLowerCase();
export function resolveExercise(name: string, library: Exercise[]): Exercise | undefined {
  return library.find(item => [item.name, ...item.aliases].some(value => key(value) === key(name)));
}
/** The name the builder gives a row the user adds. Keep in step with `IsAddedPlaceholder` on the server. */
export const isPlaceholderName = (name: string): boolean => /^\s*new\s+exercise\s*$/i.test(name);

/**
 * A written movement's identity when the server has not published one. An added, unrenamed row is
 * its own movement, so it is keyed by the row rather than by a name that says nothing about it.
 */
export function writtenMovementKey(exercise: Pick<DraftExercise, 'lineId' | 'sourceName' | 'movementKey'>): string {
  if (exercise.movementKey) return exercise.movementKey;
  if (isPlaceholderName(exercise.sourceName)) return `row\u001f${exercise.lineId}`;
  return `name\u001f${exercise.sourceName.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

/// Reps and seconds are kept in the same two bounds, so when an exercise counted one way gives way to
/// one counted the other, the old numbers mean nothing: 8 to 12 reps are not 8 to 12 seconds. The
/// sets then start from a usual target. Their number, order, rest and notes stay.
const TIMED_TARGET = { repMin: 30, repMax: 60, targetRpe: null, rir: null };
const REP_TARGET = { repMin: 8, repMax: 12, targetRpe: 8, rir: null };

type Counted = Pick<Exercise, 'trackingMode'> | undefined;
const isTimed = (exercise: Counted) => exercise?.trackingMode === 'duration';
/// Unknown on either side is not a change: numbers are only dropped when they are known to be wrong.
export const countsDifferently = (from: Counted, to: Counted): boolean => !!from && !!to && isTimed(from) !== isTimed(to);

export function withCountedTargets(sets: DraftSet[], replacement: Counted): DraftSet[] {
  const target = isTimed(replacement) ? TIMED_TARGET : REP_TARGET;
  return sets.map(set => ({
    ...set, ...target, ...(set.warmup ? { targetRpe: null } : {}),
    repsText: null, repsSource: 'userEdited', rpeSource: 'userEdited'
  }));
}

export function selectDraftExercise(exercise: DraftExercise, replacement: Exercise, library: Exercise[], keepWrittenName: boolean): DraftExercise {
  const swapping = !!exercise.exerciseId && exercise.exerciseId !== replacement.id;
  const sourceName = swapping || !keepWrittenName || isPlaceholderName(exercise.sourceName) ? replacement.name : exercise.sourceName;
  // A row just added holds the usual rep target, which nobody wrote for this exercise.
  const added = !exercise.exerciseId && isPlaceholderName(exercise.sourceName);
  const current: Counted = added ? { trackingMode: 'reps' } : swapping ? library.find(item => item.id === exercise.exerciseId) : undefined;
  const sets = countsDifferently(current, replacement) ? withCountedTargets(exercise.sets, replacement) : exercise.sets;
  const next = { ...exercise, exerciseId: replacement.id, sourceName, demoUrl: demoUrlForName(exercise.demoLinks, sourceName),
    sets: withExerciseResistance(sets, replacement) };
  if (!swapping) return next;
  next.uncertainty = settleMovementQuestion(next).uncertainty;
  const previous = library.find(item => item.id === exercise.exerciseId)?.name ?? exercise.sourceName;
  const seen = new Set([replacement.id, key(replacement.name)]);
  next.substitutions = [previous, ...(exercise.substitutions ?? [])].filter(name => {
    const match = resolveExercise(name, library);
    const identity = match?.id ?? key(name);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  }).slice(0, MAX_SUBSTITUTIONS);
  return next;
}

export function withExerciseResistance<T extends { resistanceMode?: DraftExercise['sets'][number]['resistanceMode'] }>(sets: T[], exercise: Exercise): T[] {
  const resistanceMode = resistanceModeFor(exercise.loadModel, exercise.name);
  return sets.map(set => set.resistanceMode === resistanceMode ? set : { ...set, resistanceMode });
}

/** A custom exercise as the server returned it, in the library's shape, before the library reloads. */
export function customAsExercise(created: CustomExerciseCreated): Exercise {
  return {
    id: created.id, slug: `exercise-${created.id}`, name: created.name, muscle: created.muscle,
    secondaryMuscles: created.secondaryMuscles, equipment: created.equipment, category: created.category,
    aliases: [], trackingMode: created.trackingMode, loadStepKg: created.loadStepKg, loadModel: created.loadModel, weightBasis: created.weightBasis,
    movementPattern: created.movementPattern, source: 'custom', isCustom: true, archived: created.archived
  };
}

/** Keep written names as import provenance, but show the linked catalog name in program views. */
export function draftExerciseName(exercise: DraftExercise, library: Exercise[]): string {
  return library.find(item => item.id === exercise.exerciseId)?.name ?? exercise.sourceName;
}
