import type { DraftExercise, Exercise } from '../types';
import { getSupersetGroup } from './supersets';
import { getSupersetOrder, restAppliesAfter, restSecondsAfter } from './restRules';
import { timedTargetSeconds } from './setDuration';

/** Time under the bar per set, a rough allowance; the estimate is labelled approximate. */
const SECONDS_PER_SET = 40;

/// Approximate working time plus the balanced rests the logger uses between planned sets.
export function estimateWorkoutMinutes(exercises: DraftExercise[], defaultRestSeconds: number,
  catalog: readonly Pick<Exercise, 'id' | 'trackingMode'>[] = []): number | null {
  const timedIds = new Set(catalog.filter(exercise => exercise.trackingMode === 'duration').map(exercise => exercise.id));
  const groups = new Map<string | number, Array<{
    id: string; position: number; sequenceGroup: string; prescription: DraftExercise['sets'];
    restSeconds: DraftExercise['restSeconds']; timed: boolean;
  }>>();
  exercises.forEach((exercise, position) => {
    if (!exercise.sets.length) return;
    const key = getSupersetGroup(exercise.sequenceGroup) || position;
    const group = groups.get(key) ?? [];
    group.push({
      id: exercise.lineId, position, sequenceGroup: exercise.sequenceGroup, prescription: exercise.sets,
      restSeconds: exercise.restSeconds, timed: exercise.exerciseId != null && timedIds.has(exercise.exerciseId)
    });
    groups.set(key, group);
  });

  const steps = [...groups.values()].flatMap(group => {
    const ordered = group.sort((a, b) => getSupersetOrder(a.sequenceGroup, a.position) - getSupersetOrder(b.sequenceGroup, b.position));
    const entries = ordered.flatMap((exercise, partnerIndex) => {
      let working = 0;
      return exercise.prescription.map((prescription, setIndex) => {
        const round = prescription.warmup ? 0 : ++working;
        return { exercise, prescription, setIndex, partnerIndex, round };
      });
    });
    const warmups = entries.filter(entry => entry.round === 0);
    const work = entries.filter(entry => entry.round > 0)
      .sort((a, b) => a.round - b.round || a.partnerIndex - b.partnerIndex);
    return [...warmups, ...work];
  });
  if (!steps.length) return null;

  let seconds = 0;
  steps.forEach((step, index) => {
    seconds += (step.exercise.timed ? timedTargetSeconds(step.prescription) : null) ?? SECONDS_PER_SET;
    const next = steps[index + 1];
    if (next && restAppliesAfter(step, next)) seconds += restSecondsAfter(step.exercise, step.setIndex, defaultRestSeconds);
  });
  return Math.max(5, Math.round(seconds / 60 / 5) * 5);
}
