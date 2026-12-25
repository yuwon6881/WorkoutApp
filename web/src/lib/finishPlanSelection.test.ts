import { describe, expect, it } from 'vitest';
import type { FinishPlanOption } from './finishPlanContract';
import { applicableOptions, applicableTargets, selectionConflicts, selectionInput, selectionPreview } from './finishPlanSelection';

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

  it('groups every selected change by the workout it changes, with before and after values', () => {
    expect(selectionPreview(options, { 'squat/rest': ['row-3'], 'squat/note': ['row-3'] }))
      .toEqual([{ label: 'Week 3 · row-3', changes: ['Rest 120 sec → 180 sec', 'Replaces its note'] }]);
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
});
