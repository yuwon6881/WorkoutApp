import { useEffect, useRef, type RefObject } from 'react';
import type { Exercise, Session, Unit } from '../types';
import { ApiError } from '../lib/api';
import { loadsUnder, type ExerciseLoadSettings, type LoadRule } from '../lib/exerciseLoads';
import { exerciseLoadGrid, holdsLoadGrid, withLoadGrid } from '../lib/exerciseLoadGrid';
import { saveLoads } from '../lib/exerciseLoadReads';
import type { FillProvenance } from '../lib/fillProvenance';
import { withLiveAdjustment } from '../lib/liveAdjustment';
import type { LoadGrid } from '../lib/liveAdjustmentAim';
import { useLoadGridChanges } from './useLoadGridChanges';

export type SaveExerciseWeights = (exerciseId: string, before: ExerciseLoadSettings, rule: LoadRule) => Promise<boolean>;

/// The weights an open workout steps through. A rule saved in the workout is used at once, by every
/// control and by the sets not touched yet, while the server stores it; one it refuses is taken back
/// and said. Weights changed anywhere else arrive with the next read and re-aim the same sets.
export function useWorkoutWeightSettings(args: {
  draft: Session;
  /** The draft as the controls show it. */
  shown: Session;
  exercises: Exercise[];
  unit: Unit;
  trackRir: boolean;
  written: RefObject<FillProvenance>;
  enabled: boolean;
  change: (next: Session) => Promise<boolean>;
  isCurrent: () => boolean;
  onError: (message: string) => void;
  /** Says it wherever the app is, for a refusal that comes back after the workout was put away. */
  notify?: (message: string) => void;
  onCatalogChanged?: () => void | Promise<void>;
}) {
  // A save answers after later edits, so it goes on top of the workout as it is by then.
  const live = useRef(args);
  live.current = args;
  const open = useRef(false);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);

  /// Moves untouched sets onto the weights their exercise has now; a typed or logged set is left alone.
  function aimedAtNewWeights(base: Session, exerciseIds: ReadonlySet<string>): Session {
    const { exercises, unit, trackRir, written } = live.current;
    return base.exercises.reduce((current, exercise, index) => exercise.exerciseId && exerciseIds.has(exercise.exerciseId)
      ? withLiveAdjustment(current, index, null, exerciseLoadGrid(exercise, exercises, unit), trackRir,
        written.current.filled, written.current.copied, false, written.current.manual)
      : current, base);
  }

  function use(exerciseId: string, grid: LoadGrid) {
    const { shown, change } = live.current;
    if (!open.current || holdsLoadGrid(shown, exerciseId, grid)) return;
    // Written onto the draft, so every control and a restored draft step against it too.
    void change(aimedAtNewWeights(withLoadGrid(shown, exerciseId, grid), new Set([exerciseId])));
  }

  const saveWeights: SaveExerciseWeights = async (exerciseId, before, rule) => {
    const write = saveLoads(exerciseId, { ...rule, revision: before.revision, unit: args.unit, gymProfileId: before.gymProfileId });
    use(exerciseId, loadsUnder(before, rule));
    try {
      const saved = await write;
      if (!live.current.isCurrent()) return true;
      use(exerciseId, { stepKg: saved.loadStepKg, availableLoadsKg: saved.availableLoadsKg });
      // The library shows weights too, but nothing here waits for it.
      void Promise.resolve(live.current.onCatalogChanged?.()).catch(() => undefined);
      return true;
    } catch (failure) {
      if (!live.current.isCurrent()) return false;
      use(exerciseId, { stepKg: before.loadStepKg, availableLoadsKg: before.availableLoadsKg });
      const name = live.current.draft.exercises.find(exercise => exercise.exerciseId === exerciseId)?.name ?? 'This exercise';
      const message = `${name} keeps its earlier weights. ${failure instanceof ApiError ? failure.message : 'The new ones could not be saved. Try again.'}`;
      if (open.current) live.current.onError(message);
      else live.current.notify?.(message);
      return false;
    }
  };

  useLoadGridChanges(args.draft, args.enabled, exerciseIds => {
    const next = aimedAtNewWeights(live.current.shown, exerciseIds);
    if (next !== live.current.shown) void live.current.change(next);
  });

  return saveWeights;
}
