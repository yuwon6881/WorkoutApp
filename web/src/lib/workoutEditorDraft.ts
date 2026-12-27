import type { DraftExercise, Exercise, Template } from '../types';
import { templateExerciseInput, templateToDraft } from './activeSlot';
import { selectDraftExercise } from './draftExerciseSwap';
import { blankExercise, blankSet } from './programDraftWeeks';

/// One saved workout while it is being edited. Its exercises have the same shape a program day's do,
/// so both editors use the same exercise card.
export type WorkoutDraft = {
  id: string | null;
  name: string;
  /** The label an older version of the app let a workout carry. It is no longer shown or edited, only kept. */
  focus: string;
  /** Not shown in the editor either; what the workout came with is kept. */
  note: string;
  revision: number | null;
  exercises: DraftExercise[];
  /** The exercises whose own default can be brought back. */
  restorable: string[];
  canRestore?: boolean;
  isLegacyBaseline?: boolean;
};

/// A movement picked from the library, ready to train as it is: three sets of 8 to 12, or of 30 to
/// 60 seconds when it is held.
export function libraryExercise(chosen: Exercise): DraftExercise {
  return selectDraftExercise({ ...blankExercise(), sets: [blankSet(), blankSet(), blankSet()] }, chosen, [chosen]);
}

export const newWorkoutDraft = (): WorkoutDraft =>
  ({ id: null, name: '', focus: '', note: '', revision: null, exercises: [], restorable: [] });

export function editWorkoutDraft(template: Template): WorkoutDraft {
  return {
    id: template.id,
    name: template.name,
    focus: template.focus,
    note: template.note,
    revision: template.revision,
    exercises: templateToDraft(template).exercises,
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
    // Its superset is not part of the default: pairs may have changed here since the last save.
    exercises: exercise
      ? draft.exercises.map(item => item.lineId === exerciseId ? { ...exercise, sequenceGroup: item.sequenceGroup } : item)
      : restored.exercises
  };
}

/// What Save sends. A retry of a create must send the same body, so nothing here is generated.
export function workoutDraftInput(draft: WorkoutDraft) {
  return {
    name: draft.name.trim(), focus: draft.focus.trim(), note: draft.note.trim() || null, revision: draft.revision,
    exercises: draft.exercises.map(templateExerciseInput)
  };
}

/// A value without what is empty in it and without the order of its fields, since the server writes
/// out what a draft leaves unsaid.
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key, entry]) => entry != null && entry !== '' && !(key === 'resistanceMode' && entry === 'external'))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => [key, plain(entry)]));
}

/// Whether the server already holds exactly what this draft would save. A save whose answer was lost is
/// refused as a conflict when it is sent again; this tells that apart from another device's change.
export function holdsDraft(stored: Template, draft: WorkoutDraft): boolean {
  const contents = (source: WorkoutDraft) => {
    const { name, exercises } = workoutDraftInput(source);
    // The server gives a new exercise its own key, and a swapped one its own demo.
    return JSON.stringify(plain({ name, exercises: exercises.map(exercise => ({ ...exercise, slotKey: null, demoUrl: null, demoLinks: null })) }));
  };
  return contents(editWorkoutDraft(stored)) === contents(draft);
}

/// What the lifter can change, as one comparable value.
export const workoutDraftSnapshot = (draft: WorkoutDraft): string => JSON.stringify([draft.name, draft.exercises]);
