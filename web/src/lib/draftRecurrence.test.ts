import { describe, expect, it } from 'vitest';
import type { DraftExercise, DraftSet, DraftWorkout, ProgramDraft } from '../types';
import { applyExerciseEdit, previewReach } from './exerciseEditScope';
import { recurrenceIssues } from './recurrenceIssues';

const set = (repMin: number, patch: Partial<DraftSet> = {}): DraftSet => ({
  repMin, repMax: null, targetRpe: null, restSeconds: null, tempo: null, loadText: null, notes: null,
  repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted', repsText: null, restText: null,
  rir: null, warmup: false, ...patch
} as DraftSet);
const exercise = (lineId: string, sourceName: string, sets: DraftSet[], repeatRole: string | null): DraftExercise => ({
  lineId, sourceName, exerciseId: 'squat', notes: null, sets, sequenceGroup: '', substitutions: [], restSeconds: 120, repeatRole
});
const day = (week: number, name: string, repeatGroup: string | null, exercises: DraftExercise[], blockId = 'block'): DraftWorkout => ({
  lineId: `w${week}-${name}`, week, name, focus: null, notes: null, exercises, block: null, phase: null, phaseWeek: week,
  isRestDay: false, blockId, repeatGroup
});
const squatA = (week: number, reps: number) => day(week, 'Monday', 'lower-a', [exercise(`a${week}`, 'Squat', [set(reps), set(reps), set(reps), set(reps)], 'squat-main')]);
const deadlift = (week: number) => day(week, 'Monday', 'lower-c', [exercise(`d${week}`, 'Deadlift', [set(5)], 'hinge-main')]);
const squatB = (week: number, reps: number) => day(week, 'Wednesday', 'lower-b', [exercise(`b${week}`, 'Squat', [set(reps), set(reps), set(reps)], 'squat-volume')]);

// The six-week program from the review: Monday's heavy squat every other week, Wednesday's volume squat weekly.
const program = (): ProgramDraft => ({
  programName: 'Six weeks',
  workouts: [squatA(1, 5), squatB(1, 10), deadlift(2), squatB(2, 10), squatA(3, 4), squatB(3, 9), deadlift(4), squatB(4, 9), squatA(5, 3), squatB(5, 8), deadlift(6), squatB(6, 8)]
});
const find = (draft: ProgramDraft, lineId: string) => draft.workouts.flatMap(w => w.exercises).find(e => e.lineId === lineId)!;

describe('recurrence-aware program editing', () => {
  it('reaches weeks 3 and 5 for Monday squat and leaves every Wednesday squat out, naming why', () => {
    const draft = program();
    const base = find(draft, 'a1');
    const reach = previewReach(draft, base, { ...base, restSeconds: 180 });
    expect(reach.program.map(t => t.lineId)).toEqual(['a3', 'a5']);
    expect(reach.program.every(t => t.repeat)).toBe(true);
    expect(reach.excluded).toHaveLength(6);
    expect(reach.excluded[0]).toContain('a different workout day');
  });

  it('carries the rest timer to repeats without flattening their planned rep progression', () => {
    const draft = program();
    const base = find(draft, 'a1');
    const edited = { ...base, restSeconds: 180, sets: [set(6), set(5), set(5), set(5)] };
    const next = applyExerciseEdit(draft, base, edited, 'program', []);
    expect(find(next, 'a3')).toMatchObject({ restSeconds: 180 });
    expect(find(next, 'a3').sets.map(s => s.repMin)).toEqual([4, 4, 4, 4]);
    expect(find(next, 'a5').sets.map(s => s.repMin)).toEqual([3, 3, 3, 3]);
    expect(find(next, 'b1').restSeconds).toBe(120);
  });

  it('never treats a different movement with the same group and link as a repeat', () => {
    const draft = program();
    draft.workouts[4] = day(3, 'Monday', 'lower-a', [exercise('x3', 'Deadlift', [set(5)], 'squat-main')]);
    const base = find(draft, 'a1');
    const reach = previewReach(draft, base, { ...base, notes: 'Brace' });
    expect(reach.program.map(t => t.lineId)).toEqual(['a5']);
    expect(reach.excluded.some(label => label.includes('different exercise'))).toBe(true);
    expect(recurrenceIssues(draft)[0]).toContain('links "squat-main" to different exercises');
  });

  it('isolates the same movement twice on one day by its link', () => {
    const draft = program();
    const top = exercise('top1', 'Squat', [set(3, { notes: 'Top set' })], 'squat-top');
    const backoff = exercise('off1', 'Squat', [set(8, { notes: 'Back-off' })], 'squat-backoff');
    const top3 = exercise('top3', 'Squat', [set(3, { notes: 'Top set' })], 'squat-top');
    const backoff3 = exercise('off3', 'Squat', [set(8, { notes: 'Back-off' })], 'squat-backoff');
    draft.workouts.push(day(7, 'Friday', 'lower-d', [top, backoff]), day(9, 'Friday', 'lower-d', [top3, backoff3]));
    expect(previewReach(draft, top, { ...top, notes: 'Belt' }).program.map(t => t.lineId)).toEqual(['top3']);
  });

  it('falls back to the written movement only where the program has not linked its days, and never by default', () => {
    const draft = program();
    for (const workout of draft.workouts) workout.repeatGroup = null;
    const base = find(draft, 'a1');
    const reach = previewReach(draft, base, { ...base, notes: 'Brace' });
    expect(reach.program.length).toBe(8);
    expect(reach.program.every(t => !t.repeat)).toBe(true);
  });

  it('skips set changes that do not line up and names them in the preview', () => {
    const draft = program();
    draft.workouts[8] = day(5, 'Monday', 'lower-a', [exercise('a5', 'Squat', [set(5, { warmup: true }), set(3), set(3)], 'squat-main')]);
    const base = find(draft, 'a1');
    const edited = { ...base, sets: base.sets.slice(1) };
    const reach = previewReach(draft, base, edited);
    expect(reach.program.find(t => t.lineId === 'a5')?.setsSkipped).toBe(true);
    const next = applyExerciseEdit(draft, base, edited, 'program', []);
    expect(find(next, 'a5').sets).toHaveLength(3);
    expect(find(next, 'a3').sets).toHaveLength(3);
  });

  it('flags a link used twice on one day', () => {
    const draft = program();
    draft.workouts[0].exercises.push(exercise('a1b', 'Lunge', [set(8)], 'squat-main'));
    expect(recurrenceIssues(draft)[0]).toContain('more than once');
  });
});

describe('links of a program that is already saved', () => {
  const swapped = (draft: ProgramDraft, lineId: string) => {
    const next = structuredClone(draft);
    Object.assign(find(next, lineId), { sourceName: 'Front squat', exerciseId: 'front' });
    return next;
  };

  it('lets one linked day be swapped, and the program be edited again afterwards', () => {
    const saved = program();
    const next = swapped(saved, 'a3');
    expect(recurrenceIssues(next)).toHaveLength(1);
    expect(recurrenceIssues(next, saved)).toEqual([]);
    expect(recurrenceIssues(swapped(next, 'a5'), next)).toEqual([]);
  });

  it('still names a link typed onto a different exercise', () => {
    const saved = program();
    const next = structuredClone(saved);
    next.workouts[4].exercises = [exercise('new', 'Deadlift', [set(5)], 'squat-main')];
    expect(recurrenceIssues(next, saved)[0]).toContain('links "squat-main" to different exercises');
  });

  it('refuses one link used twice on a day whatever was saved', () => {
    const saved = program();
    saved.workouts[0].exercises.push(exercise('twice', 'Squat', [set(5)], 'squat-main'));
    expect(recurrenceIssues(saved, saved)[0]).toContain('more than once');
  });
});
