import { describe, expect, it } from 'vitest';
import type { DraftExercise, Exercise, ProgramDraft, Program, Template } from '../types';
import { programToDraft } from './activeSlot';

import { selectDraftExercise, withExerciseResistance } from './draftExerciseSwap';
import { applyExerciseEdit, type EditScope } from './exerciseEditScope';
import { blankExercise, blankSet, cloneWeekDays, createEmptyProgramDraft, ensureStructureIds, groupWeeks, renumberDraft } from './programDraftWeeks';
import { setTypeOptions, type SetType } from './setTypes';
import { draftToProgramEdit } from './programEditLocks';
import { toggleRepMode, usesRepRange } from './repMode';
import { withSetAdded, withSetType } from './setEditing';
import { getSupersetGroup, moveLine, pairLines, removeLine, unlinkLine } from './supersets';
import { validateProgramEditorDocument } from './validation';

const catalog = ([
  ['bench', 'Bench press', 'reps', 'external'], ['pullup', 'Pull-up', 'reps', 'full_bodyweight'], ['row', 'Row', 'reps', 'external'],
  ['plank', 'Plank', 'duration', 'external'], ['hang', 'Dead hang', 'duration', 'full_bodyweight']
] as const).map(([id, name, trackingMode, loadModel]) => ({ id, name, trackingMode, loadModel, aliases: [] })) as unknown as Exercise[];
const byId = (id: string | null) => catalog.find(item => item.id === id)!;

/// The same numbers on every run, so a failure can be repeated from the seed it names.
function random(seed: number) {
  let state = seed + 1;
  const next = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  const upTo = (count: number) => Math.floor(next() * count);
  return { upTo, pick: <T,>(items: readonly T[]): T => items[upTo(items.length)] };
}
type Random = ReturnType<typeof random>;

const add = (dice: Random): DraftExercise => {
  const chosen = dice.pick(catalog);
  return selectDraftExercise({ ...blankExercise(), sets: [blankSet(), blankSet()] }, chosen, catalog);
};

function start(dice: Random): ProgramDraft {
  const draft = ensureStructureIds(createEmptyProgramDraft());
  return { programName: 'Plan', workouts: draft.workouts.map((day, index) => index % 2 && !day.isRestDay ? { ...day, exercises: [add(dice), add(dice), add(dice)] }
    : day.isRestDay ? day : { ...day, exercises: [add(dice)] }) };
}

function editSets(exercise: DraftExercise, dice: Random): DraftExercise {
  const timed = byId(exercise.exerciseId).trackingMode === 'duration';
  const index = dice.upTo(exercise.sets.length);
  switch (dice.upTo(5)) {
    case 0: return { ...exercise, sets: withSetType(exercise.sets, index, dice.pick(setTypeOptions).value as SetType, timed) };
    case 1: return exercise.sets.length < 24 ? { ...exercise, sets: withSetAdded(exercise.sets, timed) } : exercise;
    case 2: return exercise.sets.length > 1 ? { ...exercise, sets: exercise.sets.filter((_, position) => position !== index) } : exercise;
    case 3: return { ...exercise, sets: toggleRepMode(exercise.sets, !usesRepRange(exercise.sets), new Map()) };
    default: return { ...exercise, sets: exercise.sets.map((set, position) => position === index ? { ...set, repMin: 5, repMax: 5 + dice.upTo(4) } : set) };
  }
}

/// One thing a lifter can do on the edit page, through the same helpers the page uses.
function step(draft: ProgramDraft, dice: Random): ProgramDraft {
  const day = dice.pick(draft.workouts.filter(item => !item.isRestDay));
  const exercise = dice.pick(day.exercises);
  const inDay = (change: (exercises: DraftExercise[]) => DraftExercise[]): ProgramDraft =>
    ({ ...draft, workouts: draft.workouts.map(item => item === day ? { ...item, exercises: change(item.exercises) } : item) });
  const scope = dice.pick<EditScope>(['occurrence', 'block', 'program']);
  switch (dice.upTo(9)) {
    case 0: return inDay(list => list.length < 40 ? [...list, add(dice)] : list);
    case 1: return day.exercises.length > 1 ? inDay(list => removeLine(list, exercise.lineId)) : draft;
    case 2: return inDay(list => pairLines(list, exercise.lineId, dice.pick(list).lineId));
    case 3: return inDay(list => unlinkLine(list, exercise.lineId));
    case 4: return inDay(list => moveLine(list, exercise.lineId, dice.pick([-1, 1] as const)));
    case 5: return applyExerciseEdit(draft, exercise, selectDraftExercise(exercise, dice.pick(catalog), catalog), scope, catalog);
    case 6: {
      const weeks = groupWeeks(draft);
      if (weeks.length > 3) return draft;
      const source = weeks.at(-1)!;
      const weekId = crypto.randomUUID();
      return renumberDraft(draft, [...weeks, { ...source, weekId, days: cloneWeekDays(source.days, source.week + 1, weekId) }]);
    }
    default: return applyExerciseEdit(draft, exercise, editSets(exercise, dice), scope, catalog);
  }
}

function problems(draft: ProgramDraft): string[] {
  const found: string[] = [];
  const invalid = validateProgramEditorDocument(draft, true, true, catalog, () => true);
  if (invalid) found.push(invalid);
  for (const day of draft.workouts) {
    for (const group of new Set(day.exercises.map(exercise => getSupersetGroup(exercise.sequenceGroup)).filter(Boolean))) {
      const members = day.exercises.filter(exercise => getSupersetGroup(exercise.sequenceGroup) === group);
      if (members.length < 2) found.push(`superset ${group} has one exercise`);
      if (members.some((member, index) => member.sequenceGroup !== `${group}${index + 1}`)) found.push(`superset ${group} is out of order`);
      const first = day.exercises.indexOf(members[0]);
      if (members.some((member, index) => day.exercises[first + index] !== member)) found.push(`superset ${group} is split up`);
    }
    for (const { exerciseId, sourceName, sets } of day.exercises) {
      const exercise = byId(exerciseId);
      if (exercise.name !== sourceName) found.push(`${sourceName} is stored as ${exercise.name}`);
      if (sets.some((set, index) => set.warmup && index > 0 && !sets[index - 1].warmup)) found.push(`${sourceName}: a warm-up after a working set`);
      if (withExerciseResistance(sets, exercise).some((set, index) => set !== sets[index])) found.push(`${sourceName}: loaded as another exercise`);
      if (exercise.trackingMode === 'duration' && sets.some(set => set.targetRpe !== null || set.rir !== null)) found.push(`${sourceName}: a timed set with an effort`);
      if (exercise.trackingMode === 'duration' ? sets.some(set => set.repMin! < 5) : sets.some(set => set.repMax! > 30)) found.push(`${sourceName}: seconds read as reps`);
    }
  }
  return found;
}

/// The program as the server gives it back after storing what was sent.
function stored(sent: ReturnType<typeof draftToProgramEdit>): Program {
  const workouts = sent.days.map((day, position): Template => ({
    id: day.id ?? `day-${position}`, programId: 'p', name: day.name, focus: day.focus ?? '', note: day.note ?? '', week: day.week, position, revision: 1,
    block: day.block ?? '', phase: day.phase ?? '', phaseWeek: day.phaseWeek, isRestDay: day.isRestDay, repeatGroup: day.repeatGroup,
    exercises: day.exercises.map((exercise, index) => ({ ...exercise, id: `${position}-${index}`, name: byId(exercise.exerciseId).name, position: index,
      note: exercise.note ?? '', sequenceGroup: exercise.sequenceGroup ?? '' }))
  }));
  return { id: 'p', name: sent.name, weeks: 1, active: false, revision: 1, sourceImportId: null, days: [], completedTemplateIds: [], nextTemplateId: null, workouts };
}

/// Absent and null say the same thing to the server.
const written = (value: unknown) => JSON.parse(JSON.stringify(value, (_, item) => item ?? undefined));

describe('any run of edits to a program', () => {
  it.each(Array.from({ length: 60 }, (_, seed) => seed))('leaves a plan that can be saved and comes back the same (seed %i)', seed => {
    const dice = random(seed * 7919);
    let draft = start(dice);
    for (let turn = 0; turn < 60; turn++) {
      const next = step(draft, dice);
      expect(problems(next), `turn ${turn}`).toEqual([]);
      draft = next;
    }

    const sent = draftToProgramEdit(draft, 1, new Set(draft.workouts.map(day => day.lineId)), 'request');
    const again = draftToProgramEdit(programToDraft(stored(sent)), 1, new Set(sent.days.map(day => day.id!)), 'request');
    expect(written(again)).toEqual(written(sent));
  });
});
