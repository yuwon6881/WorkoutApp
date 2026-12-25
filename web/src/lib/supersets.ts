export interface ExerciseWithGroup {
  id: string;
  sequenceGroup?: string | null;
}

type ExerciseLine = { lineId: string; sequenceGroup: string };

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

/// The first unused group name: A to Z, then AA onwards, so a new pair never joins another one.
function freeGroup(used: ReadonlySet<string>): string {
  return [...LETTERS, ...LETTERS.map(letter => `A${letter}`)].find(name => !used.has(name))!;
}

/// Numbers a group's members in the order they are done. One left on its own is no longer paired.
export function regroup<T extends { sequenceGroup?: string | null }>(exercises: T[], group: string): T[] {
  const alone = exercises.filter(exercise => getSupersetGroup(exercise.sequenceGroup) === group).length < 2;
  let position = 1;
  return exercises.map(exercise => getSupersetGroup(exercise.sequenceGroup) === group
    ? { ...exercise, sequenceGroup: alone ? '' : `${group}${position++}` } : exercise);
}

export function getSupersetGroup(sequenceGroup?: string | null): string {
  if (!sequenceGroup) return '';
  const match = sequenceGroup.trim().match(/^[A-Za-z]+/);
  return match ? match[0].toUpperCase() : '';
}

export function getSupersetPartners<T extends ExerciseWithGroup>(
  currentId: string,
  exercises: T[]
): T[] {
  const current = exercises.find(e => e.id === currentId);
  if (!current) return [];
  const group = getSupersetGroup(current.sequenceGroup);
  if (!group) return [];
  return exercises.filter(e => e.id !== currentId && getSupersetGroup(e.sequenceGroup) === group);
}

export function pairExercises<T extends ExerciseWithGroup>(
  exercises: T[],
  idA: string,
  idB: string
): T[] {
  if (idA === idB) return exercises;
  const exA = exercises.find(e => e.id === idA);
  const exB = exercises.find(e => e.id === idB);
  if (!exA || !exB) return exercises;

  const groupA = getSupersetGroup(exA.sequenceGroup);
  const groupB = getSupersetGroup(exB.sequenceGroup);

  const targetGroup = groupA || groupB
    || freeGroup(new Set(exercises.map(e => getSupersetGroup(e.sequenceGroup)).filter(Boolean)));
  const joined = regroup(exercises.map(e => e.id === idA || e.id === idB ? { ...e, sequenceGroup: targetGroup } : e), targetGroup);
  // The partner may have come out of another superset, which then closes up or ends.
  return groupB && groupB !== targetGroup ? regroup(joined, groupB) : joined;
}

export function unlinkExercise<T extends ExerciseWithGroup>(
  exercises: T[],
  targetId: string
): T[] {
  const target = exercises.find(e => e.id === targetId);
  if (!target) return exercises;
  const group = getSupersetGroup(target.sequenceGroup);
  if (!group) return exercises;

  return regroup(exercises.map(e => (e.id === targetId ? { ...e, sequenceGroup: '' } : e)), group);
}

/// Applies an id-based pairing helper to exercises keyed by `keyOf`, without temporary fields.
function applyByKey<T extends { sequenceGroup: string }>(
  exercises: T[],
  keyOf: (exercise: T) => string,
  change: (rows: ExerciseWithGroup[]) => ExerciseWithGroup[]
): T[] {
  const groups = new Map(
    change(exercises.map(exercise => ({ id: keyOf(exercise), sequenceGroup: exercise.sequenceGroup })))
      .map(row => [row.id, row.sequenceGroup ?? ''])
  );
  return exercises.map(exercise => ({ ...exercise, sequenceGroup: groups.get(keyOf(exercise)) ?? '' }));
}

/// Brings a superset's members together where its first one stands, since they are trained back to
/// back. One that is `joining` goes last, wherever it came from.
function gatheredBy<T extends { sequenceGroup: string }>(
  exercises: T[],
  keyOf: (exercise: T) => string,
  group: string,
  joining?: string
): T[] {
  const inGroup = (exercise: T) => getSupersetGroup(exercise.sequenceGroup) === group;
  const settled = exercises.filter(exercise => inGroup(exercise) && keyOf(exercise) !== joining);
  if (!settled.length) return exercises;
  const from = exercises.indexOf(settled[0]);
  const outside = (list: T[]) => list.filter(exercise => !inGroup(exercise));
  return regroup([
    ...outside(exercises.slice(0, from)),
    ...settled,
    ...exercises.filter(exercise => keyOf(exercise) === joining),
    ...outside(exercises.slice(from))
  ], group);
}

function pairOrderedBy<T extends { sequenceGroup: string }>(
  exercises: T[],
  keyOf: (exercise: T) => string,
  keyA: string,
  keyB: string
): T[] {
  const groupOf = (list: T[], key: string) => getSupersetGroup(list.find(exercise => keyOf(exercise) === key)?.sequenceGroup);
  const [before, other] = [groupOf(exercises, keyA), groupOf(exercises, keyB)];
  if (before && before === other) return exercises;
  const paired = applyByKey(exercises, keyOf, rows => pairExercises(rows, keyA, keyB));
  const group = groupOf(paired, keyA);
  if (!group) return exercises;
  return gatheredBy(paired, keyOf, group, before ? keyB : other ? keyA : undefined);
}

function unlinkOrderedBy<T extends { sequenceGroup: string }>(
  exercises: T[],
  keyOf: (exercise: T) => string,
  key: string
): T[] {
  const group = getSupersetGroup(exercises.find(exercise => keyOf(exercise) === key)?.sequenceGroup);
  const unlinked = applyByKey(exercises, keyOf, rows => unlinkExercise(rows, key));
  return group ? gatheredBy(unlinked, keyOf, group) : unlinked;
}

function removeOrderedBy<T extends { sequenceGroup: string }>(
  exercises: T[],
  keyOf: (exercise: T) => string,
  key: string
): T[] {
  return unlinkOrderedBy(exercises, keyOf, key).filter(exercise => keyOf(exercise) !== key);
}

/// Pairs two of an editor's exercises. The one joining goes straight after the superset it joins;
/// where neither was paired, the later one moves up to follow the earlier.
export const pairLines = <T extends ExerciseLine>(exercises: T[], lineA: string, lineB: string): T[] =>
  pairOrderedBy(exercises, exercise => exercise.lineId, lineA, lineB);

/// Takes an exercise out of its superset. One from the middle goes after the partners that stay
/// paired, so they are still next to each other.
export const unlinkLine = <T extends ExerciseLine>(exercises: T[], line: string): T[] =>
  unlinkOrderedBy(exercises, exercise => exercise.lineId, line);

/// Takes an exercise out, leaving no partner behind paired with nothing.
export const removeLine = <T extends ExerciseLine>(exercises: T[], line: string): T[] =>
  removeOrderedBy(exercises, exercise => exercise.lineId, line);

/// Session-exercise equivalents sharing the exact gather/renumber logic without temporary fields.
export const pairSessionExercises = <T extends { id: string; sequenceGroup: string }>(exercises: T[], idA: string, idB: string): T[] =>
  pairOrderedBy(exercises, exercise => exercise.id, idA, idB);

export const unlinkSessionExercise = <T extends { id: string; sequenceGroup: string }>(exercises: T[], id: string): T[] =>
  unlinkOrderedBy(exercises, exercise => exercise.id, id);

export const removeSessionExercise = <T extends { id: string; sequenceGroup: string }>(exercises: T[], id: string): T[] =>
  removeOrderedBy(exercises, exercise => exercise.id, id);

/// Moves an exercise one place up or down. A superset stays in one piece: a partner changes places
/// inside it, at its edge the whole superset moves, and an exercise beside it steps over all of it.
export function moveLine<T extends ExerciseLine>(exercises: T[], line: string, by: -1 | 1): T[] {
  const runs = adjacentSupersets(exercises);
  const at = runs.findIndex(run => run.some(exercise => exercise.lineId === line));
  if (at < 0) return exercises;
  const inside = runs[at].findIndex(exercise => exercise.lineId === line);
  const moved = runs[at][inside + by] ? swapped(runs[at], inside, inside + by) : undefined;
  if (!moved && !runs[at + by]) return exercises;
  const next = (moved ? runs.map((run, index) => index === at ? moved : run) : swapped(runs, at, at + by)).flat();
  const group = getSupersetGroup(runs[at][inside].sequenceGroup);
  return group ? regroup(next, group) : next;
}

function swapped<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/// Exercises in order, with neighbours of one superset gathered into one run.
export function adjacentSupersets<T extends { sequenceGroup?: string | null }>(exercises: T[]): T[][] {
  const runs: T[][] = [];
  for (const exercise of exercises) {
    const group = getSupersetGroup(exercise.sequenceGroup);
    const last = runs.at(-1);
    if (group && last && getSupersetGroup(last[0].sequenceGroup) === group) last.push(exercise);
    else runs.push([exercise]);
  }
  return runs;
}

export interface SupersetSlot {
  group: string;
  /** 1-based place within the group, in workout order. */
  position: number;
  size: number;
}

/// Where each paired exercise sits in its superset, for the markers that show which exercises belong
/// together. An exercise alone in its group is not paired, so it has no entry.
export function supersetLayout<T extends ExerciseWithGroup>(exercises: T[]): Map<string, SupersetSlot> {
  const members = new Map<string, string[]>();
  for (const exercise of exercises) {
    const group = getSupersetGroup(exercise.sequenceGroup);
    if (group) members.set(group, [...(members.get(group) ?? []), exercise.id]);
  }
  const layout = new Map<string, SupersetSlot>();
  for (const [group, ids] of members) {
    if (ids.length < 2) continue;
    ids.forEach((id, index) => layout.set(id, { group, position: index + 1, size: ids.length }));
  }
  return layout;
}
