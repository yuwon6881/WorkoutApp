import type { LoggedSet, PreviousRepRecord, SessionExercise, Unit } from '../types';
import { normalizeSearchText } from './exerciseSearch';
import { isExternalAssisted, loadEntryFor, resistanceModeFor } from './resistanceVariant';
import { isStrengthSet } from './setTechnique';
import { sameLoadKg, toDisplay } from './training';
import { showExerciseWeight, weightUnit } from './weightBasis';
import { showSetDuration } from './setDuration';
import { loadSummary, setSummary } from './workoutLogging';

export type LivePrResult = {
  kind: 'e1rm' | 'reps' | 'both' | null;
  e1rm: number | null;
  reps: number | null;
  /** More weight than ever, whatever the reps; on an assisted movement, less help than ever. */
  heaviest: boolean;
  /** A timed set held longer than ever. */
  longest: boolean;
};

const isHold = (set: LoggedSet): boolean => set.durationSeconds != null;

// The same rule the server uses when the workout is saved (WorkoutViewBuilder.ComputePrs): a
// working set's estimated 1RM, on system load for full-bodyweight movements, has to beat the
// best of every finished session. Here it must also beat the sets already logged today, so the
// lifter hears about each improvement once. Without finished history there is nothing to beat.
// Technique sets (partials, myo-reps, drop sets) are not straight-set strength, so they neither
// announce a record nor count as one, matching the server.
export function setEstimate(exercise: SessionExercise, set: LoggedSet): number | null {
  if (!isStrengthSet(exercise, set) || isHold(set) || isExternalAssisted(exercise)) return null;
  const load = exercise.loadModel === 'full_bodyweight' ? set.systemLoadKg ?? null
    : exercise.loadModel === 'bodyweight_context_only' || exercise.loadModel === 'reps_only' ? null : set.weightKg;
  return prEstimate(load, set.reps, set.rpe, set.rir);
}

// Records are judged on a floor estimate, so a set further from failure never scores below the
// same set closer to it: effective reps clamp at the 12-rep cap (60 kg x 10 at 3 RIR counts at
// the same floor as at 2 RIR), and a reserve past what the estimate reads (5+ RIR, an RPE under 6)
// is credited as 4, never as nothing. Mirrors Progression.PrEstimate1Rm on the server; display
// estimates stay null in both cases.
const MAX_ESTIMATED_RESERVE = 4;

function prEstimate(weightKg: number | null, reps: number | null, rpe?: number | null, rir?: string | null): number | null {
  if (weightKg === null || reps === null || weightKg <= 0 || reps <= 0) return null;
  const reserve = loggedReserve(rpe, rir);
  if (reps === 1 && (reserve === null || reserve === 0)) return weightKg;
  const total = reps + Math.min(reserve ?? 0, MAX_ESTIMATED_RESERVE);
  return weightKg * (1 + Math.min(total, 12) / 30);
}

/// 10 − RPE when rated, else the logged RIR (5+ read as its bound, 5), rounded half away from zero
/// as the server rounds it. Null for an unrated set.
function loggedReserve(rpe: number | null | undefined, rir: string | null | undefined): number | null {
  if (rpe !== undefined && rpe !== null) return Math.max(0, 10 - rpe);
  const text = rir?.trim();
  if (!text) return null;
  if (text === '5+') return 5;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

/// A strength record must beat the last one by more than one weight stored two ways can differ
/// (rounded to a gram, or exactly). Mirrors Progression.RecordToleranceKg on the server.
const RECORD_TOLERANCE_KG = 0.01;

type RecordLoad = Pick<PreviousRepRecord, 'loadModel' | 'resistanceMode' | 'loadKg'>;

/// The weight a record is held at, as the lifter entered it; no weight for a movement that has
/// none to enter. A bodyweight set compares by what was added or taken off, never by the lifter's own
/// weight, which moves a little every day and is not always known. Null when the weight is unknown.
function recordLoad(exercise: SessionExercise, set: LoggedSet): RecordLoad | null {
  const loadModel = exercise.loadModel ?? 'external';
  const resistanceMode = set.resistanceMode ?? resistanceModeFor(loadModel, exercise.name);
  if (loadModel === 'reps_only' || loadModel === 'bodyweight_context_only' ||
    (loadModel === 'full_bodyweight' && resistanceMode === 'bodyweight')) return { loadModel, resistanceMode, loadKg: null };
  return set.weightKg === null ? null : { loadModel, resistanceMode, loadKg: set.weightKg };
}

const sameKind = (left: RecordLoad, right: RecordLoad): boolean =>
  left.loadModel === right.loadModel && left.resistanceMode === right.resistanceMode;

const sameLoad = (left: RecordLoad, right: RecordLoad): boolean => sameKind(left, right) &&
  (left.loadKg === null || right.loadKg === null ? left.loadKg === right.loadKg : sameLoadKg(left.loadKg, right.loadKg));

/// Whether a set done at `other` also counts against one at `load`: the same weight, or a harder one. Help
/// from a machine is entered as a weight too, and there a smaller number is the harder set.
function asHard(exercise: SessionExercise, other: RecordLoad, load: RecordLoad): boolean {
  if (sameLoad(other, load)) return true;
  if (!sameKind(other, load) || other.loadKg === null || load.loadKg === null) return false;
  return loadEntryFor(exercise) === 'assistance' ? other.loadKg < load.loadKg : other.loadKg > load.loadKg;
}

/// Whether two rows of a workout are one exercise to its records: the same library exercise, or the
/// same name when neither matched the library.
export function isSameLift(left: SessionExercise, right: SessionExercise): boolean {
  if (left.exerciseId || right.exerciseId) return left.exerciseId === right.exerciseId;
  return normalizeSearchText(left.name) === normalizeSearchText(right.name);
}

/// `sameLiftElsewhere` holds the session's other rows of the same exercise: a set logged there
/// today is already the bar to beat, as the server reads one exercise across its rows.
export function checkLivePr(exercise: SessionExercise, setIndex: number, sameLiftElsewhere: SessionExercise[] = []): LivePrResult | null {
  const set = exercise.sets[setIndex];
  if (!set || !set.done || !isStrengthSet(exercise, set)) return null;
  const others = [
    ...exercise.sets.filter((_, idx) => idx !== setIndex).map(other => ({ row: exercise, set: other })),
    ...sameLiftElsewhere.flatMap(row => row.sets.map(other => ({ row, set: other })))
  ].filter(({ row, set: other }) => other.done && isStrengthSet(row, other));

  // Strength: a higher estimated 1RM than any earlier workout, and than today's other sets.
  const estimate = setEstimate(exercise, set);
  const strength = exercise.previousBestE1rmKg != null && estimate !== null
    && estimate > exercise.previousBestE1rmKg + RECORD_TOLERANCE_KG
    && !others.some(({ row, set: other }) => (row.loadModel ?? 'external') === (exercise.loadModel ?? 'external')
      && (setEstimate(row, other) ?? 0) >= estimate - RECORD_TOLERANCE_KG);

  // Reps: more than ever at a weight used before, counting every set at a harder weight too, so
  // 50 kg × 10 is no best after 60 kg × 12.
  // A hold follows the same rule in seconds, and is never compared with reps.
  const load = recordLoad(exercise, set);
  const hold = isHold(set);
  const measure = (item: LoggedSet): number => (hold ? item.durationSeconds : item.reps) ?? 0;
  const earlier: (RecordLoad & { amount: number })[] = hold
    ? (exercise.previousHoldRecords ?? []).map(record => ({ ...record, amount: record.seconds }))
    : (exercise.previousRepRecords ?? []).map(record => ({ ...record, amount: record.reps }));
  const toBeat = load === null ? [] : [...earlier, ...others.flatMap(({ row, set: other }) => {
    const otherLoad = recordLoad(row, other);
    return otherLoad === null || isHold(other) !== hold ? [] : [{ ...otherLoad, amount: measure(other) }];
  })].filter(record => asHard(exercise, record, load));
  const counted = load !== null && measure(set) > 0;
  const most = counted && earlier.some(record => sameLoad(record, load)) && toBeat.every(record => record.amount < measure(set));
  // Weight: nothing this hard was ever done, though an earlier workout gave something to compare with.
  const heaviest = counted && load.loadKg !== null && toBeat.length === 0
    && earlier.some(record => record.loadKg !== null && sameKind(record, load));

  if (!strength && !most && !heaviest) return null;
  const reps = most && !hold;
  return { kind: strength && reps ? 'both' : strength ? 'e1rm' : reps ? 'reps' : null, e1rm: strength ? estimate : null,
    reps: reps ? set.reps : null, heaviest, longest: most && hold };
}

/// An estimate, so one decimal place is all it carries; the stored value keeps full precision.
function showEstimate(kg: number, unit: Unit): number {
  return Math.round((toDisplay(kg, unit) ?? 0) * 10) / 10;
}

type RecordMarks = Pick<LoggedSet, 'prKind' | 'prHeaviest' | 'prLongest'>;

/// Everything an exercise earned in a workout: its own kind, and the marks only its sets carry.
export const exerciseRecord = (exercise: SessionExercise): RecordMarks => ({
  prKind: exercise.prKind,
  prHeaviest: exercise.sets.some(set => set.prHeaviest),
  prLongest: exercise.sets.some(set => set.prLongest)
});

/// What kind of record it is, in the fewest words: for a record whose figures are shown elsewhere.
export function recordLabel(exercise: SessionExercise, { prKind: kind, prHeaviest, prLongest }: RecordMarks): string {
  const help = loadEntryFor(exercise) === 'assistance';
  const kinds: [string, string][] = [
    ...(kind === 'e1rm' || kind === 'both' ? [['strength', 'Strength best'] as [string, string]] : []),
    ...(prHeaviest ? [(help ? ['assistance', 'Lowest assistance'] : ['weight', 'Heaviest weight']) as [string, string]] : []),
    ...(kind === 'reps' || kind === 'both' ? [['rep', 'Rep best'] as [string, string]] : []),
    ...(prLongest ? [['hold', 'Longest hold'] as [string, string]] : [])
  ];
  if (kinds.length <= 1) return kinds[0]?.[1] ?? 'Personal best';
  const names = kinds.map(([name]) => name);
  const label = `${names.slice(0, -1).join(', ')} and ${names.at(-1)} best`;
  return label[0].toUpperCase() + label.slice(1);
}

/// A strength record as its figure: "116.7 kg est. 1RM", or per side where the weight is.
const strengthFigure = (exercise: SessionExercise, kg: number, unit: Unit): string =>
  `${showEstimate(kg, unit)} ${weightUnit(unit, exercise)} est. 1RM`;

/// Each figure keeps to one line, so a narrow screen breaks between them and never inside a weight.
const joinFigures = (figures: string[]): string => figures.map(figure => figure.replaceAll(' ', '\u00a0')).join(' · ');

/// The set a record is shown as. Several weights can each have one in a workout, and the hardest
/// says the most; between sets at one weight it is the one with the most reps.
function recordSet(exercise: SessionExercise, holds: (set: LoggedSet) => boolean | undefined): LoggedSet | undefined {
  const harder = loadEntryFor(exercise) === 'assistance' ? -1 : 1;
  return exercise.sets.filter(set => set.isPr && holds(set))
    .sort((left, right) => harder * ((right.weightKg ?? 0) - (left.weightKg ?? 0)) || (right.reps ?? 0) - (left.reps ?? 0))[0];
}

/// "Longest 1:30", or "Longest 0:45 at 20 kg" for a hold with weight.
function holdFigure(exercise: SessionExercise, set: LoggedSet, unit: Unit): string {
  const load = set.weightKg === null ? null : loadSummary(exercise, set.weightKg, unit);
  return `Longest ${showSetDuration(set.durationSeconds)}${load && load !== 'BW' ? ` at ${load}` : ''}`;
}

/// The record itself: "Heaviest 100 kg", "116.7 kg est. 1RM", "62.5 kg × 10", "Longest 1:30", or several.
/// The trophy beside it says it is a best, so the words do not; a record saved without its figures
/// falls back to its kind.
export function formatExercisePr(exercise: SessionExercise, unit: Unit): string {
  const { prKind: kind, prE1rmKg: e1rm, prReps: reps } = exercise;
  const figures: string[] = [];
  const heaviest = recordSet(exercise, set => set.prHeaviest);
  if (heaviest) {
    figures.push(loadEntryFor(exercise) === 'assistance' ? `Lowest assist ${showExerciseWeight(heaviest.weightKg, unit, exercise)}`
      : `Heaviest ${loadSummary(exercise, heaviest.weightKg, unit)}`);
  }
  if ((kind === 'e1rm' || kind === 'both') && e1rm != null) figures.push(strengthFigure(exercise, e1rm, unit));
  if (kind === 'reps' || kind === 'both') {
    const best = recordSet(exercise, set => (set.prKind === 'reps' || set.prKind === 'both') && set.reps !== null);
    if (best) figures.push(setSummary(exercise, best, unit));
    else if (reps != null) figures.push(`${reps} ${reps === 1 ? 'rep' : 'reps'}`);
  }
  const longest = recordSet(exercise, set => set.prLongest);
  if (longest) figures.push(holdFigure(exercise, longest, unit));
  return joinFigures(figures) || recordLabel(exercise, exerciseRecord(exercise));
}

/// The note shown the moment a set beats a record: which kind, then the set that did it.
export function formatLivePr(exercise: SessionExercise, set: LoggedSet, record: LivePrResult, unit: Unit): { title: string; exercise: string; figures: string } {
  const figures = [
    ...(record.e1rm !== null ? [strengthFigure(exercise, record.e1rm, unit)] : []),
    ...(record.reps !== null || record.heaviest || record.longest ? [setSummary(exercise, set, unit)] : [])
  ];
  const label = recordLabel(exercise, { prKind: record.kind, prHeaviest: record.heaviest, prLongest: record.longest });
  return { title: `New ${label[0].toLowerCase()}${label.slice(1)}`, exercise: exercise.name, figures: joinFigures(figures) };
}
