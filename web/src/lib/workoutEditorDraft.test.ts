import { describe, expect, it } from 'vitest';
import type { Exercise } from '../types';
import { mockTemplate } from '../components/nextWorkoutHeroTestFixtures';
import { pairLines } from './supersets';
import { editWorkoutDraft, libraryExercise, newWorkoutDraft, withRestoredExercise, workoutDraftInput, workoutDraftSnapshot } from './workoutEditorDraft';

function template() {
  const base = mockTemplate();
  const row = base.exercises[0];
  return { ...base, focus: 'Strength', revision: 4,
    exercises: [{ ...row, id: 'a', name: 'Barbell bench press', sourceName: 'Bench (paused)', canRestore: true, position: 0 },
      { ...row, id: 'b', name: 'Lat pulldown', sourceName: 'Lat pulldown', position: 1 }] };
}

describe('a saved workout in the editor', () => {
  it('goes back as it came when nothing was changed', () => {
    const saved = template();
    const input = workoutDraftInput(editWorkoutDraft(saved));
    expect(input).toMatchObject({ name: saved.name, focus: 'Strength', revision: 4 });
    // The stored name, not the library's: the server compares it with the workout's default.
    expect(input.exercises.map(exercise => exercise.sourceName)).toEqual(['Bench (paused)', 'Lat pulldown']);
    expect(input.exercises[0].sets).toHaveLength(saved.exercises[0].sets.length);
    expect(workoutDraftSnapshot(editWorkoutDraft(saved))).toBe(workoutDraftSnapshot(editWorkoutDraft(template())));
  });

  it('keeps edits to other exercises when one is restored', () => {
    const draft = editWorkoutDraft(template());
    draft.exercises = draft.exercises.map(exercise => ({ ...exercise, notes: `edited ${exercise.lineId}` }));
    const saved = template();
    saved.revision = 5;
    saved.exercises[0] = { ...saved.exercises[0], note: 'Default cue', canRestore: false };
    const next = withRestoredExercise(draft, saved, 'a');
    expect(next.exercises.map(exercise => exercise.notes)).toEqual(['Default cue', 'edited b']);
    expect(next).toMatchObject({ revision: 5, restorable: [] });
  });
});

describe('restoring an exercise after pairing it', () => {
  it('leaves both partners in the superset', () => {
    const draft = editWorkoutDraft(template());
    draft.exercises = pairLines(draft.exercises, 'a', 'b');
    const next = withRestoredExercise(draft, template(), 'a');
    expect(next.exercises.map(exercise => exercise.sequenceGroup)).toEqual(['A1', 'A2']);
  });
});

describe('a new workout', () => {
  it('adds a library movement as three sets under its own resistance', () => {
    const chosen = { id: 'pull-up', name: 'Pull-up', loadModel: 'full_bodyweight', aliases: [] } as unknown as Exercise;
    const added = libraryExercise(chosen);
    expect(added).toMatchObject({ exerciseId: 'pull-up', sourceName: 'Pull-up', restSeconds: 90 });
    expect(added.sets.map(set => set.resistanceMode)).toEqual(['bodyweight', 'bodyweight', 'bodyweight']);
    expect(workoutDraftInput({ ...newWorkoutDraft(), name: '  Pull day ', exercises: [added] })).toMatchObject({ name: 'Pull day', revision: null });
  });
});
