import { describe, expect, it } from 'vitest';
import type { Exercise, ProgramDraft } from '../types';
import { createEmptyProgramDraft, emptyWeekDay, groupWeeks } from './programDraftWeeks';
import { firstProgramProblem } from './programProblem';
import { libraryExercise } from './workoutEditorDraft';

const bench = { id: 'bench', name: 'Bench press', loadModel: 'external', aliases: [] } as unknown as Exercise;
const catalog = [bench];

function twoDays(): ProgramDraft {
  const draft = createEmptyProgramDraft();
  const week = groupWeeks(draft)[0];
  const second = emptyWeekDay(1, week, week.weekId, undefined, 1);
  return { programName: 'Split', workouts: [{ ...draft.workouts[0], exercises: [libraryExercise(bench)] }, second] };
}

describe('where a new program has its first problem', () => {
  it('starts empty: no made-up exercise, and days called by their place', () => {
    const [first, second] = twoDays().workouts;
    expect(createEmptyProgramDraft().workouts[0].exercises).toEqual([]);
    expect([first.name, second.name]).toEqual(['Day 1', 'Day 2']);
  });

  it('is its name before anything else', () => {
    expect(firstProgramProblem({ ...twoDays(), programName: ' ' }, catalog)).toEqual({ field: 'program-name' });
  });

  it('is the day that has no exercises, not the first day', () => {
    const draft = twoDays();
    expect(firstProgramProblem(draft, catalog)).toEqual({ field: 'add', workoutLineId: draft.workouts[1].lineId });
  });

  it('is the exercise that is not filled in, on whichever day it stands', () => {
    const draft = twoDays();
    const unfinished = libraryExercise(bench);
    unfinished.sets = [{ ...unfinished.sets[0], repMax: null }];
    draft.workouts[1] = { ...draft.workouts[1], exercises: [libraryExercise(bench), unfinished] };
    expect(firstProgramProblem(draft, catalog)).toEqual({ field: 'library', workoutLineId: draft.workouts[1].lineId, exerciseLineId: unfinished.lineId });
  });

  it('is a day without a name, and nothing once all is well', () => {
    const draft = twoDays();
    draft.workouts[1] = { ...draft.workouts[1], exercises: [libraryExercise(bench)] };
    expect(firstProgramProblem(draft, catalog)).toBeNull();
    draft.workouts[1] = { ...draft.workouts[1], name: '' };
    expect(firstProgramProblem(draft, catalog)).toEqual({ field: 'name', workoutLineId: draft.workouts[1].lineId });
  });
});
