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

/// Puts an exercise's rest back as it was in `from`, so a time tried and changed back is not an edit:
/// the plan keeps its printed range, and finishing has nothing to offer for later workouts.
export function withRestOf(exercise: SessionExercise, from: SessionExercise): SessionExercise {
  return {
    ...exercise,
    restSeconds: from.restSeconds,
    prescription: exercise.prescription.map((set, index) => {
      const { restSeconds, restText, restSource } = from.prescription[index] ?? set;
      return { ...set, restSeconds, restText, restSource };
    })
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

type RestExercise = Pick<SessionExercise, 'id' | 'sequenceGroup' | 'position'> & {
  sets?: ReadonlyArray<Pick<LoggedSet, 'warmup'>>;
  prescription?: ReadonlyArray<Pick<SetPrescription, 'warmup'>>;
};

type RestStep = Omit<WorkoutStep, 'exercise'> & { exercise: RestExercise };

function setIsWarmup(exercise: RestExercise, index: number): boolean {
  return Boolean(exercise.sets?.[index]?.warmup ?? exercise.prescription?.[index]?.warmup);
}

/// 1-based working-set number (warm-ups return null), so superset rounds match by working set rather than list index.
export function workingSetNumber(step: RestStep): number | null {
  if (isWarmupStep(step)) return null;
  if (!step.exercise.sets && !step.exercise.prescription) return step.setIndex + 1;
  let working = 0;
  for (let i = 0; i <= step.setIndex; i++) {
    const warm = i === step.setIndex ? isWarmupStep(step) : setIsWarmup(step.exercise, i);
    if (!warm) working++;
  }
  return working;
}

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
  if (nextWarmup) return true;

  // Superset transition check: hand off without rest only to a later partner in the same working round.
  const currentGroup = getSupersetGroup(currentStep.exercise.sequenceGroup);
  const nextGroup = getSupersetGroup(nextStep.exercise.sequenceGroup);
  if (currentGroup && nextGroup && currentGroup === nextGroup && currentStep.exercise.id !== nextStep.exercise.id) {
    const currentOrder = getSupersetOrder(currentStep.exercise.sequenceGroup, currentStep.exercise.position);
    const nextOrder = getSupersetOrder(nextStep.exercise.sequenceGroup, nextStep.exercise.position);
    const currentRound = workingSetNumber(currentStep);
    const nextRound = workingSetNumber(nextStep);
    if (currentOrder < nextOrder && currentRound !== null && currentRound === nextRound) {
      return false;
    }
  }

  return true;
}

export function findNextStep(exercises: SessionExercise[], currentEi: number, currentSi: number): WorkoutStep | null {
  const currentEx = exercises[currentEi];
  if (!currentEx) return null;

  // If in a superset, follow warm-ups first (own then partners), then working rounds by working-set number.
  const group = getSupersetGroup(currentEx.sequenceGroup);
  if (group) {
    const partners = exercises.filter(e => getSupersetGroup(e.sequenceGroup) === group);
    const sortedPartners = [...partners].sort((a, b) =>
      getSupersetOrder(a.sequenceGroup, a.position) - getSupersetOrder(b.sequenceGroup, b.position)
    );
    if (sortedPartners.length > 1) {
      const toStep = (exercise: SessionExercise, setIndex: number): WorkoutStep => ({
        exercise, setIndex, set: exercise.sets[setIndex], prescription: exercise.prescription[setIndex]
      });
      const firstOpen = (exercise: SessionExercise) =>
        exercise.sets.findIndex((set, index) => !set.done && (exercise.id !== currentEx.id || index !== currentSi));
      const isWarm = (exercise: SessionExercise, index: number) => setIsWarmup(exercise, index);
      const roundOf = (exercise: SessionExercise, index: number) =>
        workingSetNumber({ exercise, setIndex: index, set: exercise.sets[index], prescription: exercise.prescription[index] }) ?? 0;

      if (isWarm(currentEx, currentSi)) {
        const ownNext = firstOpen(currentEx);
        if (ownNext >= 0 && isWarm(currentEx, ownNext)) return toStep(currentEx, ownNext);
        for (const partner of sortedPartners) {
          const idx = firstOpen(partner);
          if (idx >= 0 && isWarm(partner, idx)) return toStep(partner, idx);
        }
      } else {
        const partnerIndex = sortedPartners.findIndex(e => e.id === currentEx.id);
        const currentRound = roundOf(currentEx, currentSi);
        for (const partner of sortedPartners.slice(partnerIndex + 1)) {
          const idx = firstOpen(partner);
          if (idx >= 0 && !isWarm(partner, idx) && roundOf(partner, idx) === currentRound) {
            return toStep(partner, idx);
          }
        }
      }

      // Otherwise choose the first unfinished set in round order (warm-ups first), never skipping an earlier open set.
      const pending = sortedPartners.map((exercise, groupIndex) => {
        const setIndex = firstOpen(exercise);
        if (setIndex < 0) return null;
        return { exercise, setIndex, round: isWarm(exercise, setIndex) ? 0 : roundOf(exercise, setIndex), groupIndex };
      }).filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => a.round - b.round || a.groupIndex - b.groupIndex)[0];
      if (pending) return toStep(pending.exercise, pending.setIndex);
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
