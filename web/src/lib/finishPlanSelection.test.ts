import { describe, expect, it } from 'vitest';
import type { FinishPlanOption } from './finishPlanContract';
import { applicableOptions, applicableTargets, selectionConflicts, selectionInput, targetWorkoutsSummary, updatedWorkouts } from './finishPlanSelection';

const option = (key: string, label: string, targets: [string, string][]): FinishPlanOption => ({
  key, label, targets: targets.map(([id, change]) => ({ id, label: `Week 3 · ${id}`, repeat: true, skipped: false, change }))
});
const options = [
  option('squat/rest', 'Squat · Rest 180 sec', [['row-3', 'Rest 120 sec → 180 sec']]),
  option('squat/note', 'Squat · Note', [['row-3', 'Replaces its note']]),
  option('squat2/rest', 'Squat (second) · Rest 240 sec', [['row-3', 'Rest 120 sec → 240 sec']])
];

describe('finish review selection', () => {
  it('sends nothing until a workout is selected, so finishing changes only this workout', () => {
    const summary = { options, edits: [], counts: { block: 0, program: 0 }, changes: [], changesHash: 'h', programRevision: 1, dayRevisions: {} };
    expect(selectionInput(summary, {})).toBeUndefined();
    expect(selectionInput(summary, { 'squat/rest': ['row-3'] })?.scope).toBe('selected');
  });

  it('allows several changes from one exercise on a workout but flags two exercises reaching the same one', () => {
    expect(selectionConflicts(options, { 'squat/rest': ['row-3'], 'squat/note': ['row-3'] })).toEqual([]);
    expect(selectionConflicts(options, { 'squat/rest': ['row-3'], 'squat2/rest': ['row-3'] })).toEqual(['Week 3 · row-3']);
    expect(selectionConflicts(options, { 'pairs/0': ['day-2'], 'pairs/1': ['day-2'] })).toEqual([]);
  });

  it('counts each changed workout once, however many of its exercises change', () => {
    const change = (key: string, ...weeks: number[]): FinishPlanOption => ({
      key, label: key, targets: weeks.map(week => ({ id: `${key}-${week}`, label: `Week ${week} · Upper`, repeat: false, skipped: false, week, workout: 'Upper' }))
    });
    const swaps = [change('bench/swap', 2, 3), change('row/swap', 3, 4)];
    expect(updatedWorkouts(swaps, { 'bench/swap': ['bench/swap-2', 'bench/swap-3'], 'row/swap': ['row/swap-3'] })).toBe(2);
    expect(updatedWorkouts(swaps, { 'bench/swap': [] })).toBe(0);
  });

  it('keeps only applicable future targets and hides skipped or unrelated-day options', () => {
    const allSkipped: FinishPlanOption = {
      key: 'squat/reps',
      label: 'Squat · Set 1 reps',
      targets: [{ id: 'r1', label: 'Week 3 · Monday', repeat: true, skipped: true, reason: 'Plans its own reps' }]
    };
    const differentDayOnly: FinishPlanOption = {
      key: 'bench/swap',
      label: 'Bench · Swap',
      targets: [{ id: 'r2', label: 'Week 2 · Upper · Bench · different workout day', repeat: false, skipped: false }]
    };
    const linkedWithOther: FinishPlanOption = {
      key: 'bench/note',
      label: 'Bench · Note',
      targets: [
        { id: 'r2', label: 'Week 2 · Upper · Bench · different workout day', repeat: false, skipped: false },
        { id: 'r3', label: 'Week 3 · Full · Bench', repeat: true, skipped: false }
      ]
    };
    const unlinked: FinishPlanOption = {
      key: 'row/rest',
      label: 'Row · Rest 90 sec',
      targets: [{ id: 'r4', label: 'Week 2 · Pull · Row', repeat: false, skipped: false }]
    };

    expect(applicableTargets(allSkipped)).toEqual([]);
    expect(applicableTargets(differentDayOnly)).toEqual([]);
    expect(applicableTargets(linkedWithOther).map(t => t.id)).toEqual(['r3']);
    expect(applicableTargets(unlinked).map(t => t.id)).toEqual(['r4']);
    expect(applicableOptions([allSkipped, differentDayOnly, linkedWithOther, unlinked]).map(item => item.option.key))
      .toEqual(['bench/note', 'row/rest']);
  });

  it('summarizes distinct workout counts and names for the finish choice', () => {
    expect(targetWorkoutsSummary([
      { id: 'r1', label: 'Week 3 · Push · Bench', repeat: true, skipped: false, week: 3, workout: 'Push' },
      { id: 'r2', label: 'Week 5 · Push · Bench', repeat: true, skipped: false, week: 5, workout: 'Push' }
    ])).toEqual({ count: 2, summary: 'Push in weeks 3 and 5' });

    expect(targetWorkoutsSummary([
      { id: 'r1', label: 'Week 3 · Push · Bench 1', repeat: false, skipped: false, week: 3, workout: 'Push' },
      { id: 'r2', label: 'Week 3 · Push · Bench 2', repeat: false, skipped: false, week: 3, workout: 'Push' }
    ])).toEqual({ count: 1, summary: 'Push in week 3' });

    expect(targetWorkoutsSummary([
      { id: '1', label: 'a', repeat: false, skipped: false, week: 2, workout: 'Push' },
      { id: '2', label: 'b', repeat: false, skipped: false, week: 2, workout: 'Pull' },
      { id: '3', label: 'c', repeat: false, skipped: false, week: 2, workout: 'Legs' },
      { id: '4', label: 'd', repeat: false, skipped: false, week: 2, workout: 'Upper' }
    ])).toEqual({ count: 4, summary: 'Push in week 2, Pull in week 2, Legs in week 2, Upper in week 2' });

    expect(targetWorkoutsSummary([
      { id: '1', label: 'a', repeat: false, skipped: false, week: 2, workout: 'Push' },
      { id: '2', label: 'b', repeat: false, skipped: false, week: 2, workout: 'Pull' },
      { id: '3', label: 'c', repeat: false, skipped: false, week: 2, workout: 'Legs' },
      { id: '4', label: 'd', repeat: false, skipped: false, week: 2, workout: 'Upper' },
      { id: '5', label: 'e', repeat: false, skipped: false, week: 2, workout: 'Lower' }
    ])).toEqual({ count: 5, summary: 'Push in week 2, Pull in week 2, Legs in week 2 and 2 more' });

    expect(targetWorkoutsSummary([
      { id: 'r1', label: 'Week 3 · Push', repeat: true, skipped: false }
    ])).toEqual({ count: 1, summary: null });
  });
});
