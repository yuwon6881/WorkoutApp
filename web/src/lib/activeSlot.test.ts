import { describe, expect, it } from 'vitest';
import type { Program, ProgramSummary, SetPrescription, Template } from '../types';
import { firstWeekDays, hasSlotProgress, isSlotItemFinished, optimisticRunProgress, programToDraft, restartedItem, slotLayout, slotMoveSettled, templateExerciseInput, templateToDraft } from './activeSlot';

const set: SetPrescription = {
  repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90, tempo: null, loadText: null, notes: null, repsText: null, restText: null,
  rir: '2', warmup: false, repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted'
};

function template(overrides: Partial<Template> = {}): Template {
  return {
    id: 't1', programId: null, name: 'Push', focus: '', note: '', week: 1, position: 0, revision: 1, block: '', phase: '',
    phaseWeek: 1, isRestDay: false, exercises: [{ id: 'e1', exerciseId: 'bench', sourceName: 'Bench', name: 'Bench press', note: '',
      position: 0, sets: [set], sequenceGroup: '', substitutions: [] }],
    ...overrides
  };
}

function program(overrides: Partial<ProgramSummary> = {}): ProgramSummary {
  return {
    id: 'p1', name: 'Block', weeks: 2, active: true, revision: 3, sourceImportId: null, completedTemplateIds: [], nextTemplateId: 'd1',
    lifecycleStatus: 'active',
    days: [
      { id: 'd1', name: 'Day A', focus: '', block: '', phase: '', week: 1, phaseWeek: 1, position: 0, isRestDay: false, exerciseCount: 1 },
      { id: 'd2', name: 'Day B', focus: '', block: '', phase: '', week: 2, phaseWeek: 2, position: 0, isRestDay: false, exerciseCount: 1 }
    ],
    progress: { runId: 'r1', currentWeek: 1, currentAttempt: 1, passedDays: 0, totalDays: 1, days: [] },
    ...overrides
  };
}

describe('active slot progress', () => {
  it('treats a fresh first week as no progress', () => {
    expect(hasSlotProgress({ kind: 'program', program: program() })).toBe(false);
  });

  it('counts passed days, later weeks, week resets, and a finished run as progress', () => {
    const base = program().progress!;
    expect(hasSlotProgress({ kind: 'program', program: program({ progress: { ...base, passedDays: 1 } }) })).toBe(true);
    expect(hasSlotProgress({ kind: 'program', program: program({ progress: { ...base, currentWeek: 2 } }) })).toBe(true);
    expect(hasSlotProgress({ kind: 'program', program: program({ progress: { ...base, currentAttempt: 2 } }) })).toBe(true);
    const finished = program({ lifecycleStatus: 'completed', nextTemplateId: null });
    expect(hasSlotProgress({ kind: 'program', program: finished })).toBe(true);
    expect(isSlotItemFinished({ kind: 'program', program: finished })).toBe(true);
  });

  it('never reports progress for a library program', () => {
    expect(hasSlotProgress({ kind: 'program', program: program({ active: false, lifecycleStatus: 'completed' }) })).toBe(false);
  });

  it('treats a standalone workout as finished only once its active run is ticked', () => {
    expect(hasSlotProgress({ kind: 'template', template: template({ active: true }) })).toBe(false);
    const done = template({ active: true, activeCompletedAt: '2026-10-02T10:00:00Z' });
    expect(hasSlotProgress({ kind: 'template', template: done })).toBe(true);
    expect(isSlotItemFinished({ kind: 'template', template: done })).toBe(true);
  });
});

describe('programToDraft', () => {
  it('maps saved days and exercises into the editor document in week and position order', () => {
    const saved: Program = {
      ...program(),
      workouts: [
        template({ id: 'd2', programId: 'p1', name: 'Day B', week: 2, block: 'Base', phase: 'Accumulation', phaseWeek: 2 }),
        template({ id: 'd1', programId: 'p1', name: 'Day A', week: 1, block: 'Base', phase: 'Accumulation', sourcePage: 4 })
      ]
    };
    const draft = programToDraft(saved);
    expect(draft.programName).toBe('Block');
    expect(draft.workouts.map(day => day.lineId)).toEqual(['d1', 'd2']);
    expect(draft.workouts[0]).toMatchObject({ block: 'Base', phase: 'Accumulation', sourcePage: 4, focus: null });
    expect(draft.workouts[0].exercises[0]).toMatchObject({ lineId: 'e1', sourceName: 'Bench press', exerciseId: 'bench' });
    expect(draft.workouts[0].exercises[0].sets[0]).toMatchObject({ repMin: 8, repMax: 10, rir: '2', warmup: false });
  });
});

describe('optimisticRunProgress', () => {
  it('keeps a run the server already reported', () => {
    const reported = program().progress!;
    const summary = program({ progress: reported });
    expect(optimisticRunProgress(summary)).toBe(reported);
  });

  it("counts only the first week's days, as the server does, while activation is in flight", () => {
    const days = [
      { id: 'w1a', name: 'A', focus: '', block: '', phase: '', week: 1, phaseWeek: 1, position: 0, isRestDay: false, exerciseCount: 1 },
      { id: 'w1r', name: 'Rest', focus: '', block: '', phase: '', week: 1, phaseWeek: 1, position: 1, isRestDay: true, exerciseCount: 0 },
      { id: 'w2a', name: 'A', focus: '', block: '', phase: '', week: 2, phaseWeek: 2, position: 0, isRestDay: false, exerciseCount: 1 },
      { id: 'w3a', name: 'A', focus: '', block: '', phase: '', week: 3, phaseWeek: 3, position: 0, isRestDay: false, exerciseCount: 1 }
    ];
    const progress = optimisticRunProgress(program({ active: false, progress: null, days }));
    expect(progress).toMatchObject({ runId: 'optimistic', currentWeek: 1, currentAttempt: 1, passedDays: 0, totalDays: 2 });
    expect(progress!.days.map(day => [day.templateId, day.status, day.isRestDay, day.position]))
      .toEqual([['w1a', 'pending', false, 0], ['w1r', 'pending', true, 1]]);
  });

  it('has no run for a program without days', () => {
    expect(optimisticRunProgress(program({ progress: null, days: [] }))).toBeNull();
  });
});

describe('a saved exercise shown under its library name', () => {
  const shown = () => templateToDraft(template()).exercises[0];

  it('goes back under the name it was written with, so a day nobody changed is not a change', () => {
    expect(shown().sourceName).toBe('Bench press');
    expect(templateExerciseInput(shown()).sourceName).toBe('Bench');
    expect(templateExerciseInput({ ...shown(), notes: 'Slow' }).sourceName).toBe('Bench');
  });

  it('takes the new name once it is swapped, and the written one again when swapped back', () => {
    const swapped = { ...shown(), exerciseId: 'incline', sourceName: 'Incline press' };
    expect(templateExerciseInput(swapped).sourceName).toBe('Incline press');
    expect(templateExerciseInput({ ...swapped, exerciseId: 'bench', sourceName: 'Bench press' }).sourceName).toBe('Bench');
  });
});

describe('one active slot for programs and workouts', () => {
  const block = program({ id: 'p1', active: true });
  const other = program({ id: 'p2', name: 'Next block', active: false, progress: null });
  const push = template({ id: 't1', active: false });
  const legs = template({ id: 't2', name: 'Legs', active: true });
  const ids = (items: readonly { id: string }[]) => items.map(item => item.id);

  it('keeps what is active out of the library, whichever kind it is', () => {
    const withProgram = slotLayout([block, other], [push], null);
    expect(withProgram.holder).toEqual({ kind: 'program', program: block });
    expect([ids(withProgram.libraryPrograms), ids(withProgram.libraryTemplates)]).toEqual([['p2'], ['t1']]);
    const withWorkout = slotLayout([other], [push, legs], null);
    expect(withWorkout.holder).toEqual({ kind: 'template', template: legs });
    expect([ids(withWorkout.libraryPrograms), ids(withWorkout.libraryTemplates)]).toEqual([['p2'], ['t1']]);
  });

  it('puts the program that held the slot back in the library as soon as a workout takes it', () => {
    const layout = slotLayout([block, other], [push], { type: 'set-active', item: { kind: 'template', template: push } });
    expect(layout.holder).toEqual({ kind: 'template', template: push });
    expect([ids(layout.libraryPrograms), ids(layout.libraryTemplates)]).toEqual([['p1', 'p2'], []]);
  });

  it('puts the workout that held the slot back in the library as soon as a program takes it', () => {
    const layout = slotLayout([other], [push, legs], { type: 'set-active', item: { kind: 'program', program: other } });
    expect(layout.holder).toEqual({ kind: 'program', program: other });
    expect([ids(layout.libraryPrograms), ids(layout.libraryTemplates)]).toEqual([[], ['t1', 't2']]);
  });

  it('empties the slot while its holder goes back to the library', () => {
    const layout = slotLayout([block], [push], { type: 'set-library', item: { kind: 'program', program: block } });
    expect(layout.holder).toBeNull();
    expect(ids(layout.libraryPrograms)).toEqual(['p1']);
  });

  it('waits for both lists before letting go of a move, since one can arrive before the other', () => {
    const move = { type: 'set-active', item: { kind: 'template', template: push } } as const;
    const pushActive = template({ id: 't1', active: true });
    expect(slotMoveSettled([block], [push], move)).toBe(false);
    // The workouts are new and the programs still old: the old program must not flash back.
    expect(slotMoveSettled([block], [pushActive], move)).toBe(false);
    expect(slotMoveSettled([program({ id: 'p1', active: false })], [push], move)).toBe(false);
    expect(slotMoveSettled([program({ id: 'p1', active: false })], [pushActive], move)).toBe(true);
    const back = { type: 'set-library', item: { kind: 'program', program: block } } as const;
    expect(slotMoveSettled([block], [], back)).toBe(false);
    expect(slotMoveSettled([program({ id: 'p1', active: false })], [], back)).toBe(true);
  });

  it('starts a restarted program over on the page until the server answers with its new run', () => {
    const before = program({ id: 'p1', active: true });
    const item = restartedItem({ kind: 'program', program: before });
    const runId = before.progress?.runId ?? null;
    const layout = slotLayout([before, other], [push], { type: 'restart', item, runId });
    expect(layout.holder).toBe(item);
    expect(item.kind === 'program' && item.program.progress).toMatchObject({ runId: 'optimistic', passedDays: 0 });
    expect(ids(layout.libraryPrograms)).toEqual(['p2']);
    expect(slotMoveSettled([before], [], { type: 'restart', item, runId })).toBe(false);
    const fresh = program({ id: 'p1', active: true, progress: { ...before.progress!, runId: 'run-2' } });
    expect(slotMoveSettled([fresh], [], { type: 'restart', item, runId })).toBe(true);
  });

  it('takes a deleted program or workout off the page at once, out of the slot or the library', () => {
    const fromSlot = slotLayout([block, other], [push], { type: 'remove', item: { kind: 'program', program: block } });
    expect([fromSlot.holder, ids(fromSlot.libraryPrograms)]).toEqual([null, ['p2']]);
    const fromLibrary = slotLayout([block, other], [push], { type: 'remove', item: { kind: 'template', template: push } });
    expect([fromLibrary.holder, ids(fromLibrary.libraryTemplates)]).toEqual([{ kind: 'program', program: block }, []]);
    expect(slotMoveSettled([block], [push], { type: 'remove', item: { kind: 'program', program: block } })).toBe(false);
    expect(slotMoveSettled([], [push], { type: 'remove', item: { kind: 'program', program: block } })).toBe(true);
  });

  it("names a program's first week by its days", () => {
    const days = program().days;
    const week = program({ days: [
      { ...days[0], id: 'c', name: '', position: 2 }, { ...days[0], id: 'a', name: 'Day 1 Push', position: 0 },
      { ...days[0], id: 'b', name: 'Rest day', isRestDay: true, position: 1 }, { ...days[1], week: 2 }
    ] });
    expect(firstWeekDays(week).map(day => day.name)).toEqual(['Push', 'Rest', 'Day 3']);
  });
});
