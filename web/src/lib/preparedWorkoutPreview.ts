import type { DraftWorkout, Exercise, Session, Template, Unit } from '../types';
import { toDraftSet } from './activeSlot';
import { previewLoadLabel } from './startPreviewLoads';

export type PreparedPreviewModel = {
  day: DraftWorkout;
  setLoads: Map<string, (string | null)[]>;
  exercises: Exercise[];
};

/// Shapes a prepared session into the read-only day model the live preview uses, so an offline
/// preview shows the same reps, pre-filled loads, rests, warm-ups, supersets and time estimate. A
/// session does not say where its day stands in the plan; the plan's own copy on this device does.
export function preparedSessionToPreview(
  workout: Session,
  unit: Unit,
  catalog: readonly Exercise[],
  template: Template | null = null
): PreparedPreviewModel {
  const ordered = [...workout.exercises].sort((left, right) => left.position - right.position);
  const setLoads = new Map<string, (string | null)[]>();
  const catalogIds = new Set(catalog.map(item => item.id));
  const synthetic: Exercise[] = [];

  const exercises = ordered.map(exercise => {
    const sets = exercise.prescription.length
      ? exercise.prescription.map(toDraftSet)
      : exercise.sets.map(set => ({
          repMin: set.reps,
          repMax: set.reps,
          targetRpe: set.rpe,
          restSeconds: null,
          tempo: null,
          loadText: null,
          notes: null,
          repsSource: 'extracted' as const,
          rpeSource: 'extracted' as const,
          restSource: 'extracted' as const,
          repsText: null,
          restText: null,
          warmup: set.warmup,
          rir: set.rir ?? null,
          ...(set.resistanceMode ? { resistanceMode: set.resistanceMode } : {})
        }));

    const labels: (string | null)[] = [];
    for (const set of exercise.sets) {
      labels[set.position] = previewLoadLabel(
        { position: set.position, warmup: set.warmup, weightKg: set.weightKg, resistanceMode: set.resistanceMode ?? 'external' },
        unit,
        { weightBasis: exercise.weightBasis }
      );
    }
    setLoads.set(exercise.id, labels);

    if (exercise.trackingMode === 'duration') {
      const lookupId = exercise.exerciseId ?? exercise.id;
      if (!catalogIds.has(lookupId)) {
        catalogIds.add(lookupId);
        synthetic.push({
          id: lookupId,
          slug: lookupId,
          name: exercise.name,
          muscle: '',
          equipment: '',
          aliases: [],
          loadStepKg: exercise.loadStepKg ?? 0,
          loadModel: exercise.loadModel,
          trackingMode: 'duration',
          weightBasis: exercise.weightBasis,
          isCustom: false,
          archived: false
        });
      }
    }

    return {
      lineId: exercise.id,
      sourceName: exercise.name,
      exerciseId: exercise.exerciseId ?? (exercise.trackingMode === 'duration' ? exercise.id : null),
      notes: exercise.note || null,
      sets,
      sequenceGroup: exercise.sequenceGroup,
      substitutions: exercise.substitutions,
      restSeconds: exercise.restSeconds ?? null,
      sourcePage: exercise.sourcePage ?? null
    };
  });

  return {
    day: {
      lineId: workout.templateId ?? workout.id,
      week: template?.week ?? 1,
      name: workout.name,
      focus: template?.focus || null,
      notes: workout.note || template?.note || null,
      block: template?.block || null,
      phase: template?.phase || null,
      phaseWeek: template?.phaseWeek ?? 1,
      isRestDay: false,
      exercises
    },
    setLoads,
    exercises: synthetic.length ? [...catalog, ...synthetic] : [...catalog]
  };
}
