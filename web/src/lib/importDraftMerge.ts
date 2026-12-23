import type { DraftExercise, DraftWorkout, ImportDraft } from '../types';
import { workoutLabel } from './draftRecurrence';

export type MergeSide = 'mine' | 'theirs';

/// Something two devices both changed, to different values, in the lifter's words.
export type MergeCollision = { key: string; label: string };

export type DraftMerge = {
  /// Every change from both devices, with `prefer` deciding only the collisions.
  draft: ImportDraft;
  collisions: MergeCollision[];
  /// Whether the merged draft says anything the server does not already hold.
  addsToTheirs: boolean;
};

const PLACEMENT = ['week', 'phaseWeek', 'block', 'phase', 'blockId', 'weekId'] as const;
/// Filled in by the server, or by moving a day or pairing an exercise, so a difference here is not
/// an edit to the thing itself.
const NOT_CONTENT = new Set<string>([...PLACEMENT, 'movementKey', 'slotKey', 'sourceReference', 'repeatUncertain', 'sequenceGroup']);

/// One value written the same way whichever device or the server wrote it: absent, null, empty and
/// untrimmed text are the same thing, and key order does not matter.
function canonical(value: unknown): unknown {
  if (typeof value === 'string') return value.trim() || undefined;
  if (Array.isArray(value)) return value.length > 0 ? value.map(item => canonical(item) ?? null) : undefined;
  if (value === null || typeof value !== 'object') return value ?? undefined;
  const entries = Object.entries(value).filter(([key]) => !NOT_CONTENT.has(key))
    .map(([key, item]) => [key, canonical(item)] as const).filter(([, item]) => item !== undefined && item !== false)
    .sort(([left], [right]) => left < right ? -1 : 1);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

const print = (value: unknown) => JSON.stringify(canonical(value)) ?? '';

/// Numbers ids in the order they appear, so ids each device generated for itself still compare.
function ordinals() {
  const seen = new Map<string, number>();
  return (kind: string, id: string | null | undefined) => {
    const key = `${kind}:${id ?? ''}`;
    if (!seen.has(key)) seen.set(key, seen.size);
    return seen.get(key);
  };
}

/// Which days there are, in what order, and which weeks and blocks they form.
function dayPlaces(draft: ImportDraft): string {
  const ordinal = ordinals();
  return JSON.stringify(draft.workouts.map(day => [day.lineId, day.week, ordinal('week', day.weekId), ordinal('block', day.blockId),
    day.block?.trim() ?? '', day.phase?.trim() ?? '']));
}

/// Which exercises a day holds, in what order, and which are paired.
function exercisePlaces(day: DraftWorkout): string {
  const ordinal = ordinals();
  return JSON.stringify(day.exercises.map(exercise => [exercise.lineId, exercise.sequenceGroup ? ordinal('pair', exercise.sequenceGroup) : null]));
}

const dayDetails = ({ exercises: _exercises, ...details }: DraftWorkout) => print(details);
function programDetails({ workouts: _days, programName: _name, ...details }: ImportDraft) { return print(details); }

type Line = { lineId: string };
const byLine = <T extends Line>(items: readonly T[] | undefined) => new Map((items ?? []).map(item => [item.lineId, item]));

/// Combines what this device changed with what another device saved meanwhile, both starting from
/// `base`. A change made on one side only is always kept, down to the single exercise; only a thing
/// both sides changed differently is a collision, and there `prefer` wins.
export function mergeImportDrafts(base: ImportDraft, mine: ImportDraft, theirs: ImportDraft, prefer: MergeSide = 'theirs'): DraftMerge {
  const collisions: MergeCollision[] = [];
  const chosen = <T>(own: T, other: T) => prefer === 'mine' ? own : other;

  /// `read` prints what is being compared; the item it came from is what is returned.
  const pick = <T>(read: (item: T) => string, before: T | undefined, own: T, other: T, key: string, label: string): T => {
    const [start, left, right] = [before === undefined ? null : read(before), read(own), read(other)];
    if (left === right || left === start) return other;
    if (right === start) return own;
    collisions.push({ key, label });
    return chosen(own, other);
  };

  /// Which side's list of days (or exercises) is used. A thing one side removed while the other
  /// edited it is a collision too, and then the chosen side's list is used whole.
  const pickList = <H, T extends Line>(read: (holder: H) => string, items: (holder: H) => readonly T[], before: H | undefined, own: H, other: H,
    key: string, label: string, name: (item: T) => string): H => {
    const count = collisions.length;
    const placed = pick(read, before, own, other, key, label);
    if (collisions.length > count) return placed;
    const [kept, start] = [byLine(items(placed)), byLine(before ? items(before) : undefined)];
    const lost = items(placed === own ? other : own).filter(item => {
      const original = start.get(item.lineId);
      return !kept.has(item.lineId) && original && print(original) !== print(item);
    });
    for (const item of lost) collisions.push({ key: `removed-${item.lineId}`, label: `${name(item)}, changed on one device and removed on the other` });
    return lost.length > 0 ? chosen(own, other) : placed;
  };

  const mergeDay = (before: DraftWorkout | undefined, own: DraftWorkout, other: DraftWorkout, label: string): DraftWorkout => {
    if (print(own) === print(other) && exercisePlaces(own) === exercisePlaces(other)) return other;
    if (!before || own.isRestDay !== other.isRestDay) {
      const whole = (day: DraftWorkout) => `${print(day)}${exercisePlaces(day)}`;
      return pick(whole, before, own, other, own.lineId, label);
    }
    const details = pick(dayDetails, before, own, other, own.lineId, `${label}, its name or notes`);
    const placed = pickList(exercisePlaces, (day: DraftWorkout) => day.exercises, before, own, other, `${own.lineId}-order`,
      `${label}, its list of exercises`, (exercise: DraftExercise) => `${label} · ${exercise.sourceName}`);
    const [start, left, right] = [byLine(before.exercises), byLine(own.exercises), byLine(other.exercises)];
    const exercises = placed.exercises.map(slot => {
      const [mineLine, theirLine] = [left.get(slot.lineId), right.get(slot.lineId)];
      if (!mineLine || !theirLine) return slot;
      const content = pick<DraftExercise>(print, start.get(slot.lineId), mineLine, theirLine, slot.lineId, `${label} · ${slot.sourceName}`);
      return content.sequenceGroup === slot.sequenceGroup ? content : { ...content, sequenceGroup: slot.sequenceGroup };
    });
    return { ...details, exercises };
  };

  const placed = pickList(dayPlaces, (draft: ImportDraft) => draft.workouts, base, mine, theirs, 'arrangement',
    'The order or number of weeks and days', workoutLabel);
  const { programName } = pick(draft => draft.programName.trim(), base, mine, theirs, 'name', 'The program name');
  const { workouts: _days, programName: _name, ...details } = pick(programDetails, base, mine, theirs, 'program', 'Items kept as written');
  const [start, left, right] = [byLine(base.workouts), byLine(mine.workouts), byLine(theirs.workouts)];
  const workouts = placed.workouts.map((slot): DraftWorkout => {
    const [own, other] = [left.get(slot.lineId), right.get(slot.lineId)];
    if (!own || !other) return slot;
    const content = mergeDay(start.get(slot.lineId), own, other, workoutLabel(slot));
    const placement = Object.fromEntries(PLACEMENT.map(key => [key, slot[key]])) as Pick<DraftWorkout, typeof PLACEMENT[number]>;
    return content === slot ? slot : { ...content, ...placement };
  });

  const draft: ImportDraft = { ...details, programName, workouts };
  const addsToTheirs = dayPlaces(draft) !== dayPlaces(theirs) || draft.programName.trim() !== theirs.programName.trim()
    || programDetails(draft) !== programDetails(theirs)
    || workouts.some(day => { const other = right.get(day.lineId)!; return print(day) !== print(other) || exercisePlaces(day) !== exercisePlaces(other); });
  return { draft, collisions, addsToTheirs };
}
