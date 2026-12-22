import type { DraftExercise, Exercise, Template } from '../types';
import { templateExerciseInput, templateToDraft } from './activeSlot';
import { withExerciseResistance } from './draftExerciseSwap';
import { blankExercise, blankSet } from './importDraftWeeks';

/// One saved workout while it is being edited. Its exercises have the same shape a program day's do,
/// so both editors use the same exercise card.
export type WorkoutDraft = {
  id: string | null;
  name: string;
  /** The label an older version of the app let a workout carry. It is no longer shown or edited, only kept. */
  focus: string;
  revision: number | null;
  exercises: DraftExercise[];
  /** The exercises whose own default can be brought back. */
  restorable: string[];
  canRestore?: boolean;
  isLegacyBaseline?: boolean;
};

/// A movement picked from the library, ready to train as it is: three sets of 8 to 12.
export function libraryExercise(chosen: Exercise): DraftExercise {
  return { ...blankExercise(), sourceName: chosen.name, exerciseId: chosen.id,
    sets: withExerciseResistance([blankSet(), blankSet(), blankSet()], chosen) };
}

export const newWorkoutDraft = (): WorkoutDraft =>
  ({ id: null, name: '', focus: '', revision: null, exercises: [], restorable: [] });

export function editWorkoutDraft(template: Template): WorkoutDraft {
  const written = new Map(template.exercises.map(exercise => [exercise.id, exercise.sourceName || exercise.name]));
  return {
    id: template.id,
    name: template.name,
    focus: template.focus,
    revision: template.revision,
    // The name as stored, not as displayed: sending the library's name back would read as an edit
    // of a workout nobody changed.
    exercises: templateToDraft(template).exercises.map(exercise => ({ ...exercise, sourceName: written.get(exercise.lineId) ?? exercise.sourceName })),
    restorable: template.exercises.filter(exercise => exercise.canRestore).map(exercise => exercise.id),
    canRestore: template.canRestore,
    isLegacyBaseline: template.isLegacyBaseline
  };
}

/// The one exercise the server just restored, and the revision that came with it. Edits to every
/// other exercise are still the lifter's own and stay.
export function withRestoredExercise(draft: WorkoutDraft, saved: Template, exerciseId: string): WorkoutDraft {
  const restored = editWorkoutDraft(saved);
  const exercise = restored.exercises.find(item => item.lineId === exerciseId);
  return {
    ...draft,
    revision: restored.revision,
    restorable: restored.restorable,
    canRestore: restored.canRestore,
    isLegacyBaseline: restored.isLegacyBaseline,
    exercises: exercise ? draft.exercises.map(item => item.lineId === exerciseId ? exercise : item) : restored.exercises
  };
}

/// What Save sends. A retry of a create must send the same body, so nothing here is generated.
export function workoutDraftInput(draft: WorkoutDraft) {
  return {
    name: draft.name.trim(), focus: draft.focus.trim(), note: null, revision: draft.revision,
    exercises: draft.exercises.map(templateExerciseInput)
  };
}

/// What the lifter can change, as one comparable value.
export const workoutDraftSnapshot = (draft: WorkoutDraft): string => JSON.stringify([draft.name, draft.exercises]);
