import type { DraftExercise, Exercise, ProgramDraft } from '../types';
import {
  applyExerciseEdit,
  changedFields,
  diffExercise,
  editableSnapshot,
  withoutFirstLink,
  type ChangeField,
  type EditReach,
  type EditScope,
  type ExerciseEdit,
  type UnsavedExercise
} from './exerciseEditScope';

export type { ExerciseEdit } from './exerciseEditScope';

/// Several exercises of one day saved together, so the lifter is asked where their changes should
/// reach once, at the end, instead of once per exercise.
export type PendingEdit = {
  /// The exercise as last saved.
  base: DraftExercise;
  /// The saved exercise with the held edits laid over it.
  edited: DraftExercise;
  /// The changed fields that could travel to another occurrence, in display order.
  fields: ChangeField[];
  /// The other occurrences each scope would change, named by workout.
  reach: EditReach;
};

/// Only the editable fields come from the held draft; superset pairing and the rest of the row's
/// identity are changed outside the editor, so they always follow the saved exercise.
export function mergeEditedFields(saved: DraftExercise, draft: DraftExercise): DraftExercise {
  return {
    ...saved,
    sourceName: draft.sourceName, exerciseId: draft.exerciseId, restSeconds: draft.restSeconds,
    notes: draft.notes, sets: draft.sets, substitutions: draft.substitutions, demoUrl: draft.demoUrl
  };
}

/// The day's held edits, in the order the exercises appear. An edit made from an exercise that has
/// since been saved differently is stale and an edit that no longer differs has nothing to save;
/// both are left out.
export function pendingEdits(
  saved: DraftExercise[],
  unsaved: ReadonlyMap<string, UnsavedExercise>,
  reach: (base: DraftExercise, edited: DraftExercise) => EditReach
): PendingEdit[] {
  return saved.flatMap(base => {
    const held = unsaved.get(base.lineId);
    if (!held || held.base !== editableSnapshot(base)) return [];
    const edited = mergeEditedFields(base, held.draft);
    const change = diffExercise(base, edited);
    if (!change) return [];
    // A first library link travels with the written movement by itself, so it is not a choice here.
    const travelling = withoutFirstLink(base, change);
    const reached = reach(base, edited);
    const fields = travelling ? changedFields(travelling) : [];
    return [{ base, edited, fields: reached.recounted ? fields.filter(field => field !== 'sets') : fields, reach: reached }];
  });
}

/// Whether the lifter has anything to decide: an edit with nowhere else to go saves at once.
export const needsReview = (pending: PendingEdit[]): boolean =>
  pending.some(item => item.fields.length > 0 && item.reach.program.length > 0);

/// Nothing leaves the occurrence being edited unless the lifter chooses it.
export const reviewDefaultScope = (): EditScope => 'occurrence';

/// Applies every edit to one draft, so a single write carries them all and none rewrites another.
export function applyExerciseEdits(
  draft: ProgramDraft, edits: ExerciseEdit[], library: Exercise[], frozenDayIds?: ReadonlySet<string>
): ProgramDraft {
  return edits.reduce((current, edit) =>
    applyExerciseEdit(current, edit.base, edit.edited, edit.scope, library, frozenDayIds, { carry: edit.carry }), draft);
}
