import type { LoggedSet, SessionExercise, SetPrescription } from '../types';
import { getSupersetGroup } from './supersets';
import { planRestRange, type RestMode } from './restRange';

type RestPlan = Pick<SessionExercise, 'prescription' | 'restSeconds'>;

export function withExerciseRestSeconds(exercise: SessionExercise, seconds: number): SessionExercise {
  return {
    ...exercise,
    restSeconds: seconds,
    prescription: exercise.prescription.map(set => ({ ...set, restSeconds: seconds, restText: null, restSource: 'userEdited' }))
  };
}

export type WorkoutStep = {
  exercise: SessionExercise;
  setIndex: number;
  set?: LoggedSet | null;
  prescription?: SetPrescription | null;
};

export function getSupersetOrder(sequenceGroup?: string | null, position?: number): number {
  if (sequenceGroup) {
    const match = sequenceGroup.match(/\d+/);
    if (match) return parseInt(match[0], 10);
  }
  return (position ?? 0) + 1;
}

/// How long to rest after logging a set: the exercise's own rest timer when it has one (set in the
/// builder, taken from the program's document, or picked during the workout), otherwise the rest its plan
/// gives the set just logged, otherwise the account default.
export function restSecondsAfter(
  exercise: RestPlan,
  setIndex: number,
  accountDefault: number,
  mode: RestMode = 'balanced'
): number {
  if (mode !== 'balanced') {
    const range = planRestRange(exercise, setIndex);
    if (range) return mode === 'minimal' ? range.minSeconds : range.maxSeconds;
  }
  return exercise.restSeconds ?? exercise.prescription[setIndex]?.restSeconds ?? accountDefault;
}

/// The rest an exercise shows: its own rest timer, else what its first working set prescribes, so a
/// leading warm-up's shorter rest is not mistaken for the exercise's.
export function exerciseRestSeconds(
  exercise: RestPlan,
  accountDefault: number,
  mode: RestMode = 'balanced'
): number {
  const workingIndex = exercise.prescription.findIndex(set => !set.warmup);
  const targetIndex = workingIndex >= 0 ? workingIndex : 0;
  return restSecondsAfter(exercise, targetIndex, accountDefault, mode);
}

type RestStep = Omit<WorkoutStep, 'exercise'> & { exercise: Pick<SessionExercise, 'id' | 'sequenceGroup' | 'position'> };

export function isWarmupStep(step: RestStep | null | undefined): boolean {
  return Boolean(step?.set?.warmup ?? step?.prescription?.warmup);
}

export function restAppliesAfter(
  currentStep: RestStep,
  nextStep: RestStep | null | undefined,
  unplanned = false
): boolean {
  const currentWarmup = isWarmupStep(currentStep);
  const nextWarmup = isWarmupStep(nextStep);
  // No rest timer after the final remaining set of a planned workout. An empty workout adds each
  // set by hand, so every logged set is the last one so far and still earns the default rest.
  if (!nextStep) return unplanned;
  // Only the final warm-up before working sets needs recovery. Working sets (including myo-reps
  // and drop sets) rest before the next set, except for the immediate superset handoff.
  if (currentWarmup) return !nextWarmup;

  // Superset transition check:
  // If both exercises share a non-empty superset group and are different exercises:
  const currentGroup = getSupersetGroup(currentStep.exercise.sequenceGroup);
  const nextGroup = getSupersetGroup(nextStep.exercise.sequenceGroup);
  if (currentGroup && nextGroup && currentGroup === nextGroup && currentStep.exercise.id !== nextStep.exercise.id) {
    const currentOrder = getSupersetOrder(currentStep.exercise.sequenceGroup, currentStep.exercise.position);
    const nextOrder = getSupersetOrder(nextStep.exercise.sequenceGroup, nextStep.exercise.position);
    if (currentOrder < nextOrder && currentStep.setIndex === nextStep.setIndex) {
      return false;
    }
  }

  return true;
}

export function findNextStep(exercises: SessionExercise[], currentEi: number, currentSi: number): WorkoutStep | null {
  const currentEx = exercises[currentEi];
  if (!currentEx) return null;

  // If in a superset, look for the next partner in the same superset group
  const group = getSupersetGroup(currentEx.sequenceGroup);
  if (group) {
    const partners = exercises.filter(e => getSupersetGroup(e.sequenceGroup) === group);
    const sortedPartners = [...partners].sort((a, b) =>
      getSupersetOrder(a.sequenceGroup, a.position) - getSupersetOrder(b.sequenceGroup, b.position)
    );
    if (sortedPartners.length > 1) {
      const partnerIndex = sortedPartners.findIndex(e => e.id === currentEx.id);
      const sameRound = sortedPartners.slice(partnerIndex + 1).find(exercise =>
        exercise.sets[currentSi] && !exercise.sets[currentSi].done);
      if (sameRound) {
        return { exercise: sameRound, setIndex: currentSi, set: sameRound.sets[currentSi], prescription: sameRound.prescription[currentSi] };
      }

      // Finish the group before leaving it, including partners with uneven or skipped sets.
      const pending = sortedPartners.map(exercise => ({
        exercise,
        setIndex: exercise.sets.findIndex((set, index) => !set.done && (exercise.id !== currentEx.id || index !== currentSi))
      })).filter(step => step.setIndex >= 0).sort((a, b) => a.setIndex - b.setIndex)[0];
      if (pending) {
        const { exercise, setIndex } = pending;
        return { exercise, setIndex, set: exercise.sets[setIndex], prescription: exercise.prescription[setIndex] };
      }
    }
  }

  // Straight sets or fallback: next uncompleted set in current exercise
  for (let si = currentSi + 1; si < currentEx.sets.length; si++) {
    if (!currentEx.sets[si].done) {
      return {
        exercise: currentEx,
        setIndex: si,
        set: currentEx.sets[si],
        prescription: currentEx.prescription[si]
      };
    }
  }

  // Next exercises with uncompleted sets (wrapping to earlier exercises skipped out of order)
  for (let offset = 1; offset < exercises.length; offset++) {
    const ei = (currentEi + offset) % exercises.length;
    const nextEx = exercises[ei];
    const firstUncompleted = nextEx.sets.findIndex(s => !s.done);
    if (firstUncompleted >= 0) {
      return {
        exercise: nextEx,
        setIndex: firstUncompleted,
        set: nextEx.sets[firstUncompleted],
        prescription: nextEx.prescription[firstUncompleted]
      };
    }
  }

  return null;
}
