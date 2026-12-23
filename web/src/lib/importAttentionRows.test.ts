import { describe, expect, it } from 'vitest';
import type { DraftWorkout, ImportDraft, ImportView } from '../types';
import { applyAttentionFix } from './importAttentionFixes';
import { buildAttentionRows } from './importAttentionRows';

const day = (lineId: string, week: number, names: string[] = ['Bench press'], extra: Partial<DraftWorkout> = {}): DraftWorkout => ({
  lineId, week, name: 'Upper', focus: null, notes: null, block: 'Block 1', phase: null, phaseWeek: week, isRestDay: false,
  exercises: names.map((sourceName, index) => ({ lineId: `${lineId}-${index}`, sourceName, exerciseId: null, notes: null, sets: [], sequenceGroup: '', substitutions: [] })),
  ...extra
});
const draft = (...workouts: DraftWorkout[]): ImportDraft => ({ programName: 'Plan', workouts });
const view = (reviewIssues: ImportView['reviewIssues'], unresolved: ImportView['unresolved'] = []) => ({ unresolved, reviewIssues }) as ImportView;
const conflict = (line: string, extra = {}) => ({ code: 'effort_instruction_conflict', severity: 'warning', setIndex: 1,
  message: 'The note and the target disagree on effort.', workoutLineId: line.split('-')[0], exerciseLineId: line, keepKey: `effort_instruction_conflict:${line}:1`, ...extra });

describe('what an import still needs', () => {
  it('lists one contradiction printed every week once, naming the exercise and its weeks', () => {
    const source = draft(day('a', 1), day('b', 2), day('c', 5));
    const rows = buildAttentionRows(view([conflict('a-0'), conflict('b-0'), conflict('c-0')]), source);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: 'The effort instructions disagree', place: 'Bench press · Weeks 1–3', target: { exerciseLineId: 'a-0' } });
    expect(applyAttentionFix(source, rows[0].fix!).keptIssues).toEqual(['a', 'b', 'c'].map(id => `effort_instruction_conflict:${id}-0:1`));
  });

  it('keeps different exercises apart and leaves notes out', () => {
    const source = draft(day('a', 1, ['Bench press', 'Row']));
    const rows = buildAttentionRows(view([conflict('a-0'), conflict('a-1'), conflict('a-1', { severity: 'info' })]), source);
    expect(rows.map(row => row.place)).toEqual(['Bench press · Week 1 · Upper', 'Row · Week 1 · Upper']);
  });

  it('offers no way to keep an item that needs a change', () => {
    const rows = buildAttentionRows(view([conflict('a-0', { keepKey: null })]), draft(day('a', 1)));
    expect(rows[0].fix).toBeUndefined();
  });

  it('closes a gap by numbering the weeks in a row', () => {
    const source = draft(day('a', 1), day('b', 4), day('c', 6));
    const [row] = buildAttentionRows(view([{ code: 'phase_week_gap', severity: 'warning', message: 'This phase jumps.', workoutLineId: 'b', targetField: 'week' }]), source);
    expect(applyAttentionFix(source, row.fix!).workouts.map(item => item.week)).toEqual([1, 2, 3]);
  });

  it('tells a gap in the numbers of the file, on the week the strip shows', () => {
    const source = draft(day('a', 1), day('b', 2), day('c', 4));
    const [row] = buildAttentionRows(view([{ code: 'phase_week_gap', severity: 'warning', message: 'This phase jumps.', workoutLineId: 'c', targetField: 'week' }]), source);
    expect(row.place).toBe('Week 3 · Upper');
    expect(row.message).toBe('The file calls this week 4, right after week 2. Close the gap if nothing is missing, or add the missing week.');
  });

  it('says where an exercise without a library match is', () => {
    const source = draft(day('a', 1), day('b', 2));
    const unresolved = (occurrences: number) => [{ lineId: 'b-0', sourceName: 'Bench press', slotKey: 's', block: 'Program', occurrences }] as unknown as ImportView['unresolved'];
    expect(buildAttentionRows(view([], unresolved(1)), source)[0].place).toBe('Week 2 · Upper');
    expect(buildAttentionRows(view([], unresolved(3)), source)[0].place).toBe('3 workouts, first in Week 2 · Upper');
  });

  it('keeps a longer cycle only when a program can hold it', () => {
    const overflow = [{ code: 'week_day_overflow', severity: 'warning', message: '3 days exceed the limit.', workoutLineId: 'd7' }];
    const days = (count: number) => draft(...Array.from({ length: count }, (_, index) => day(`d${index}`, 1)));
    const [row] = buildAttentionRows(view(overflow), days(10));
    expect(applyAttentionFix(days(10), row.fix!).sourceWeekDays).toBe(10);
    expect(buildAttentionRows(view(overflow), days(15))[0].fix).toBeUndefined();
  });

  it('raises repeat links the server would refuse, and can remove them', () => {
    const linked = (id: string, week: number, name: string) => {
      const item = day(id, week, [name], { repeatGroup: 'A' });
      return { ...item, exercises: item.exercises.map(exercise => ({ ...exercise, repeatRole: 'main' })) };
    };
    const source = draft(linked('a', 1, 'Squat'), linked('b', 2, 'Deadlift'), linked('c', 3, 'Squat'));
    const [row] = buildAttentionRows(view([]), source);
    expect(row.target).toMatchObject({ workoutLineId: 'a', targetField: 'repeats' });
    const fixed = applyAttentionFix(source, row.fix!);
    expect(fixed.workouts.map(item => item.exercises[0].repeatRole)).toEqual([null, null, null]);
    expect(buildAttentionRows(view([]), fixed)).toEqual([]);
  });

  it('points an exercise to link at its library picker', () => {
    const rows = buildAttentionRows(view([], [{ lineId: 'a-0', sourceName: 'Bench press', block: 'Block 1', occurrences: 4 }]), draft(day('a', 1)));
    expect(rows[0]).toMatchObject({ title: 'Map Bench press', place: '4 workouts, first in Week 1 · Upper', target: { workoutLineId: 'a', targetField: 'library' } });
  });
});
