import type { DraftExercise, DraftSet, Exercise, ProgramDraft } from '../types';
import { demoUrlForName } from './demoLinks';
import { countsDifferently, selectDraftExercise, withCountedTargets, withExerciseResistance, writtenMovementKey } from './draftExerciseSwap';
import { resolveDraftTargets, workoutLabel } from './draftRecurrence';
import { applySetChange, setChangeFits, type SetChange } from './setChangeFit';

/// Which occurrences of an exercise a saved edit reaches. This occurrence is the default; a block
/// or the whole program reaches confirmed repeats of the same workout day or, where the program
/// has not linked its days, the same written movement (`draftRecurrence.ts`).
export type EditScope = 'occurrence' | 'block' | 'program';

export type { SetChange } from './setChangeFit';

/// What an edit changed on the fields that can reach other occurrences. A field that did not
/// change is absent, so applying it elsewhere never overwrites that occurrence's own value.
export type ExerciseChange = {
  library?: { exerciseId?: string | null; sourceName?: string; viaSubstitution: boolean };
  rest?: { restSeconds: number | null };
  notes?: { notes: string | null };
  sets?: SetChange;
};

export type ChangeField = keyof ExerciseChange;
export const CHANGE_FIELDS: readonly ChangeField[] = ['library', 'rest', 'notes', 'sets'];

export type Occurrence = { workoutLineId: string; exercise: DraftExercise };

/// One other occurrence a scope would change, as the review names it.
export type ReachTarget = {
  lineId: string;
  workoutLineId: string;
  label: string;
  repeat: boolean;
  /// The set change does not line up with this occurrence's sets, so its sets stay as they are.
  setsSkipped: boolean;
  /// Progression values (reps, load, effort) this occurrence plans for itself and keeps.
  keptOwn: number;
};

export type EditReach = {
  block: ReachTarget[]; program: ReachTarget[]; excluded: string[];
  /// The replacement is timed where the old exercise had reps, or the other way round. Its sets only
  /// make sense with it, so they travel with the exercise and are not a choice of their own.
  recounted?: boolean;
};

/// One exercise's edit as the review settles it: where it reaches, and which of its changed
/// fields travel there (the rest stay on this occurrence only).
export type ExerciseEdit = { base: DraftExercise; edited: DraftExercise; scope: EditScope; carry?: readonly ChangeField[] };

/// What the exercise editor needs from whoever owns the draft document.
export type ExerciseEditing = {
  /// Commits several edited exercises in one write, each with its own scope, so none rewrites another.
  saveAll: (edits: ExerciseEdit[]) => Promise<void>;
  reach: (base: DraftExercise, edited: DraftExercise) => EditReach;
  /// Edits not saved yet, held above the day dialog so closing it cannot silently lose them.
  unsaved: Map<string, UnsavedExercise>;
};

export type UnsavedExercise = { base: string; draft: DraftExercise };

/// The fields an editor changes, as one comparable value.
export const editableSnapshot = (exercise: DraftExercise): string => JSON.stringify([
  exercise.sourceName, exercise.exerciseId, exercise.restSeconds ?? null, exercise.notes ?? '',
  exercise.sets, exercise.substitutions, exercise.demoUrl ?? null
]);

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sameSet = (a: DraftSet, b: DraftSet) => sameValue(a, b);

function changedSetKeys(from: DraftSet, to: DraftSet): Partial<DraftSet> {
  const patch: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(from), ...Object.keys(to)] as (keyof DraftSet)[]);
  for (const key of keys) {
    if (!sameValue(from[key], to[key])) patch[key] = to[key] === undefined ? null : to[key];
  }
  return patch as Partial<DraftSet>;
}

/// Sets carry no identity, so a removal is located by the position whose absence leaves the
/// rows that remain most like the edited list. Every position that scores as well is a tie.
function removalIndex(working: DraftSet[], next: DraftSet[]): { index: number; ties: number[] } {
  const scores = working.map((_, candidate) => working
    .filter((__, index) => index !== candidate)
    .reduce((count, set, index) => count + (index < next.length && sameSet(set, next[index]) ? 1 : 0), 0));
  const best = Math.max(...scores);
  const tied = scores.flatMap((score, index) => score === best ? [index] : []);
  // Trimming the last of identical rows is by far the likeliest edit.
  const index = tied[tied.length - 1];
  return { index, ties: tied.filter(candidate => candidate !== index) };
}

export function diffSets(base: DraftSet[], next: DraftSet[]): SetChange | null {
  const working = [...base];
  const removed: number[] = [];
  const ties: number[][] = [];
  while (working.length > next.length) {
    const removal = removalIndex(working, next);
    removed.push(removal.index);
    ties.push(removal.ties);
    working.splice(removal.index, 1);
  }
  const patches: SetChange['patches'] = [];
  for (let index = 0; index < working.length; index++) {
    const patch = changedSetKeys(working[index], next[index]);
    if (Object.keys(patch).length > 0) patches.push({ index, patch });
  }
  const appended = next.slice(working.length);
  if (!removed.length && !patches.length && !appended.length) return null;
  return { removed, ...(ties.some(list => list.length) ? { ties } : {}), patches, appended };
}

const withoutResistance = ({ resistanceMode: _follows, ...set }: DraftSet): DraftSet => set;

/// The library exercise that replaces one counted the other way, or undefined when nothing changes
/// between reps and time.
function recountedAs(from: string | null | undefined, to: string | null | undefined, library: Exercise[]): Exercise | undefined {
  if (!from || !to || from === to) return undefined;
  const replacement = library.find(item => item.id === to);
  return countsDifferently(library.find(item => item.id === from), replacement) ? replacement : undefined;
}

export function diffExercise(base: DraftExercise, next: DraftExercise): ExerciseChange | null {
  const change: ExerciseChange = {};
  const idChanged = base.exerciseId !== next.exerciseId;
  const nameChanged = base.sourceName !== next.sourceName;
  if (idChanged || nameChanged) {
    change.library = {
      ...(idChanged ? { exerciseId: next.exerciseId } : {}),
      ...(nameChanged ? { sourceName: next.sourceName } : {}),
      viaSubstitution: idChanged && !sameValue(base.substitutions, next.substitutions)
    };
  }
  if ((base.restSeconds ?? null) !== (next.restSeconds ?? null)) change.rest = { restSeconds: next.restSeconds ?? null };
  if ((base.notes ?? '') !== (next.notes ?? '')) change.notes = { notes: next.notes };
  // How a movement is loaded follows from the exercise, so a swap alone is not a change to the sets.
  const sets = idChanged ? diffSets(base.sets.map(withoutResistance), next.sets.map(withoutResistance)) : diffSets(base.sets, next.sets);
  if (sets) change.sets = sets;
  return Object.keys(change).length > 0 ? change : null;
}

const FIELD_LABELS: Record<ChangeField, string> = {
  library: 'library exercise', rest: 'rest timer', notes: 'notes', sets: 'sets and reps'
};

export const changedFields = (change: ExerciseChange): ChangeField[] => CHANGE_FIELDS.filter(field => change[field]);
export const fieldLabel = (field: ChangeField) => FIELD_LABELS[field];

/// The other occurrences the scope reaches. Library mapping (`movement`) links every row of the
/// same written movement; every other edit follows the program's recurrence links.
export function findOccurrences(
  draft: ProgramDraft,
  base: DraftExercise,
  scope: EditScope,
  /// Days an edit must never reach, such as days an activated program has already passed.
  frozenDayIds?: ReadonlySet<string>,
  matching: 'recurrence' | 'movement' = 'recurrence'
): Occurrence[] {
  if (scope === 'occurrence') return [];
  if (matching === 'movement') return movementOccurrences(draft, base, scope, frozenDayIds);
  return (resolveDraftTargets(draft, base, scope, frozenDayIds)?.targets ?? [])
    .map(target => ({ workoutLineId: target.workout.lineId, exercise: target.exercise }));
}

function movementOccurrences(draft: ProgramDraft, base: DraftExercise, scope: 'block' | 'program', frozenDayIds?: ReadonlySet<string>): Occurrence[] {
  const key = writtenMovementKey(base);
  const home = draft.workouts.find(workout => workout.exercises.some(item => item.lineId === base.lineId));
  if (!home) return [];
  const block = home.blockId ?? home.block ?? '';
  return draft.workouts.flatMap(workout => workout.isRestDay || frozenDayIds?.has(workout.lineId)
    || (scope === 'block' && (workout.blockId ?? workout.block ?? '') !== block)
    ? []
    : workout.exercises
      .filter(exercise => exercise.lineId !== base.lineId && writtenMovementKey(exercise) === key)
      .map(exercise => ({ workoutLineId: workout.lineId, exercise })));
}

/// What each scope would change, named by workout, with what it leaves alone and why.
export function previewReach(draft: ProgramDraft, base: DraftExercise, edited: DraftExercise, frozenDayIds?: ReadonlySet<string>, library: Exercise[] = []): EditReach {
  const change = diffExercise(base, edited);
  const recounted = recountedAs(base.exerciseId, edited.exerciseId, library);
  const counted = (list: DraftSet[]) => recounted ? withCountedTargets(list, recounted) : list;
  const describe = (scope: 'block' | 'program') => (resolveDraftTargets(draft, base, scope, frozenDayIds)?.targets ?? []).map(target => {
    const sets = change?.sets;
    const [from, own] = [counted(base.sets), counted(target.exercise.sets)];
    const fits = !sets || setChangeFits(from, own, sets);
    return {
      lineId: target.exercise.lineId,
      workoutLineId: target.workout.lineId,
      label: `${workoutLabel(target.workout)} · ${target.exercise.sourceName}`,
      repeat: target.repeat,
      setsSkipped: !fits,
      keptOwn: sets && fits ? applySetChange(from, own, sets).keptOwn : 0
    };
  });
  const excluded = (resolveDraftTargets(draft, base, 'program', frozenDayIds)?.excluded ?? [])
    .map(item => `${workoutLabel(item.workout)} · ${item.exercise.sourceName}: ${item.reason}`);
  return { block: describe('block'), program: describe('program'), excluded, ...(recounted ? { recounted: true } : {}) };
}

function applyLibraryChange(
  exercise: DraftExercise,
  change: NonNullable<ExerciseChange['library']>,
  library: Exercise[]
): DraftExercise {
  const next: DraftExercise = { ...exercise };
  if (change.exerciseId !== undefined) next.exerciseId = change.exerciseId;
  if (change.sourceName !== undefined) {
    next.sourceName = change.sourceName;
    next.demoUrl = demoUrlForName(exercise.demoLinks, change.sourceName);
  }
  if (change.viaSubstitution && change.exerciseId !== undefined) {
    const replacement = library.find(item => item.id === change.exerciseId);
    if (replacement) next.substitutions = selectDraftExercise(exercise, replacement, library).substitutions;
  }
  return next;
}

/// Carries only the changed fields onto another occurrence, leaving everything it prescribes
/// for itself (its own sets, RIR taper, rest and notes) alone. A set change that does not line up
/// with the occurrence's sets is skipped rather than landing on a set with another job.
export function applyChange(exercise: DraftExercise, change: ExerciseChange, library: Exercise[], sourceSets: DraftSet[]): DraftExercise {
  let next = exercise;
  let from = sourceSets;
  const recounted = recountedAs(exercise.exerciseId, change.library?.exerciseId, library);
  if (change.library) next = applyLibraryChange(next, change.library, library);
  if (recounted) {
    next = { ...next, sets: withCountedTargets(next.sets, recounted) };
    from = withCountedTargets(sourceSets, recounted);
  }
  if (change.rest) next = { ...next, restSeconds: change.rest.restSeconds };
  if (change.notes) next = { ...next, notes: change.notes.notes };
  if (change.sets && setChangeFits(from, next.sets, change.sets)) next = { ...next, sets: applySetChange(from, next.sets, change.sets).sets };
  const replacement = change.library?.exerciseId ? library.find(item => item.id === change.library!.exerciseId) : undefined;
  return replacement ? { ...next, sets: withExerciseResistance(next.sets, replacement) } : next;
}

function onlyCarried(change: ExerciseChange, carry: readonly ChangeField[] | undefined): ExerciseChange | null {
  if (!carry) return change;
  const kept = Object.fromEntries(Object.entries(change).filter(([field]) => carry.includes(field as ChangeField))) as ExerciseChange;
  return Object.keys(kept).length ? kept : null;
}

type EditOptions = { carry?: readonly ChangeField[]; matching?: 'recurrence' | 'movement' };

/// What one edit writes onto the other occurrences its scope reaches, by exercise line.
function carriedChanges(
  draft: ProgramDraft, { base, edited, scope }: ExerciseEdit, library: Exercise[],
  frozenDayIds: ReadonlySet<string> | undefined, options: EditOptions
): (exercise: DraftExercise) => DraftExercise {
  const diff = diffExercise(base, edited);
  const firstLink = diff && isFirstLink(base, diff) ? { library: diff.library } : null;
  const rest = diff ? withoutFirstLink(base, diff) : null;
  const carry = options.carry && recountedAs(base.exerciseId, edited.exerciseId, library)
    ? CHANGE_FIELDS.filter(field => options.carry!.includes(field === 'sets' ? 'library' : field)) : options.carry;
  const change = rest ? onlyCarried(rest, carry) : null;
  const reached = new Set(change ? findOccurrences(draft, base, scope, frozenDayIds, options.matching).map(item => item.exercise.lineId) : []);
  const linked = new Set(firstLink ? movementOccurrences(draft, base, 'block', frozenDayIds)
    .filter(item => !item.exercise.exerciseId).map(item => item.exercise.lineId) : []);
  return exercise => {
    if (exercise.lineId === base.lineId) return exercise;
    const next = firstLink && linked.has(exercise.lineId) ? applyChange(exercise, firstLink, library, base.sets) : exercise;
    return change && reached.has(exercise.lineId) ? applyChange(next, change, library, base.sets) : next;
  };
}

/// An exercise's own edit, laid over whatever the day's other edits carried to it: a field it
/// changed itself is its own, and one it left alone takes what was carried.
function withOwnEdit(saved: DraftExercise, carried: DraftExercise, { base, edited }: ExerciseEdit, library: Exercise[]): DraftExercise {
  if (carried === saved) return edited;
  const own = diffExercise(base, edited);
  if (!own) return carried;
  const next = applyChange(carried, own, library, base.sets);
  if (!own.sets) return next;
  // Its own sets are the ones on screen when it was saved, unless a carried exercise is counted differently.
  return recountedAs(edited.exerciseId, next.exerciseId, library) ? next : { ...next, sets: edited.sets };
}

/// Commits edited exercises and carries each one's chosen fields to the occurrences its scope
/// reaches. Two of them can reach each other (one movement twice on a day), so where every edit
/// goes is settled on the draft as it was, and the order they are listed in changes nothing.
export function commitExerciseEdits(
  draft: ProgramDraft,
  edits: readonly ExerciseEdit[],
  library: Exercise[],
  frozenDayIds?: ReadonlySet<string>,
  matching?: EditOptions['matching']
): ProgramDraft {
  const own = new Map(edits.map(edit => [edit.edited.lineId, edit]));
  const carries = edits.map(edit => carriedChanges(draft, edit, library, frozenDayIds, { carry: edit.carry, matching }));
  return {
    ...draft,
    workouts: draft.workouts.map(workout => frozenDayIds?.has(workout.lineId) ? workout : ({
      ...workout,
      exercises: workout.exercises.map(exercise => {
        const carried = carries.reduce((next, carry) => carry(next), exercise);
        const edit = own.get(exercise.lineId);
        return edit ? withOwnEdit(exercise, carried, edit, library) : carried;
      })
    }))
  };
}

/// One exercise's edit on its own (`commitExerciseEdits`).
export function applyExerciseEdit(
  draft: ProgramDraft,
  base: DraftExercise,
  edited: DraftExercise,
  scope: EditScope,
  library: Exercise[],
  frozenDayIds?: ReadonlySet<string>,
  options: EditOptions = {}
): ProgramDraft {
  return commitExerciseEdits(draft, [{ base, edited, scope, carry: options.carry }], library, frozenDayIds, options.matching);
}

/// Linking a written movement that had no library exercise is mapping, not a change to the plan:
/// the same written movement in the block is still unlinked, and it links with it whatever the
/// scope (`grouped slot mapping`). Swapping one linked exercise for another is a plan change.
export const isFirstLink = (base: DraftExercise, change: ExerciseChange): boolean =>
  !!change.library && !base.exerciseId && change.library.exerciseId !== undefined && !!change.library.exerciseId;

/// The change without a first link, which travels on its own; null when nothing else changed.
export function withoutFirstLink(base: DraftExercise, change: ExerciseChange): ExerciseChange | null {
  if (!isFirstLink(base, change)) return change;
  return onlyCarried(change, CHANGE_FIELDS.filter(field => field !== 'library'));
}
