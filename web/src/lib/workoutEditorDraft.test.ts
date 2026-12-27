import { describe, expect, it } from 'vitest';
import type { Exercise } from '../types';
import { mockTemplate } from '../components/nextWorkoutHeroTestFixtures';
import { pairLines } from './supersets';
import { editWorkoutDraft, holdsDraft, libraryExercise, newWorkoutDraft, withRestoredExercise, workoutDraftInput, workoutDraftSnapshot } from './workoutEditorDraft';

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

describe('what a workout carries besides its exercises', () => {
  it('keeps the note it came with, which the editor does not show', () => {
    expect(workoutDraftInput(editWorkoutDraft({ ...template(), note: 'Belt from set three' })).note).toBe('Belt from set three');
    expect(workoutDraftInput(editWorkoutDraft({ ...template(), note: '' })).note).toBeNull();
  });
});

describe('a save whose answer was lost', () => {
  it('is recognised when the server already holds the draft, however it writes the gaps', () => {
    const draft = editWorkoutDraft(template());
    const chosen = { id: 'curl', name: 'Curl', loadModel: 'external', aliases: [] } as unknown as Exercise;
    const added = libraryExercise(chosen);
    const edited = { ...draft, name: 'Upper ', exercises: [...draft.exercises, added] };
    const stored = { ...template(), name: 'Upper', revision: 5, exercises: [...template().exercises, {
      id: 'new', exerciseId: 'curl', name: 'Curl', sourceName: 'Curl', note: '', position: 2, sequenceGroup: '', substitutions: [], restSeconds: 90, slotKey: 'slot-9',
      sets: added.sets.map(set => ({ ...set, resistanceMode: 'external' as const, sourcePage: null }))
    }] };
    expect(holdsDraft(stored, edited)).toBe(true);
    expect(holdsDraft({ ...stored, name: 'Upper B' }, edited)).toBe(false);
    expect(holdsDraft({ ...stored, exercises: stored.exercises.slice(0, 2) }, edited)).toBe(false);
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
