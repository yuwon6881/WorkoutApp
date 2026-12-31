import type { LoggedSet, Session, SessionExercise, SetPrescription, Unit } from '../types';

const PER_KG = 2.2046226218;

/// How many of the shown unit make a kilogram, for a step or limit that must not be rounded.
export const displayFactor = (unit: Unit): number => unit === 'lb' ? PER_KG : 1;

/// Storage is kilograms. Display converts, and an unknown load stays unknown rather than
/// becoming a zero the user never entered.
export const toDisplay = (kg: number | null, unit: Unit): number | null =>
  kg === null ? null : unit === 'lb' ? Math.round(kg * PER_KG * 100) / 100 : kg;

/// The step for an exercise with no resolved rule, matching the server's Progression.DefaultStep.
export const defaultLoadStepKg = (unit: Unit): number => unit === 'lb' ? 5 / PER_KG : 2.5;

/// Two stored loads closer than this are one physical weight: a pound entry was once rounded to a
/// gram, and is unrounded from the watch or a prefilled suggestion. Mirrors
/// ProgressionEvidence.LoadToleranceKg on the server.
export const LOAD_TOLERANCE_KG = 0.005;
export const sameLoadKg = (left: number, right: number): boolean => Math.abs(left - right) < LOAD_TOLERANCE_KG;

/// Pounds convert without rounding, as the server's own pound steps and the watch do: a typed
/// 225 lb is then the very kilograms a prefilled 225 lb suggestion holds, so progression and
/// records see one load rather than two a fraction of a gram apart.
export const toKg = (value: number | null, unit: Unit): number | null =>
  value === null ? null : unit === 'lb' ? value / PER_KG : value;

export const showWeight = (kg: number | null, unit: Unit): string => {
  const value = toDisplay(kg, unit);
  return value === null ? '—' : `${Number(value.toFixed(2))} ${unit}`;
};

export const showVolume = (kg: number | null, unit: Unit): string => {
  const value = toDisplay(kg, unit);
  return value === null ? '—' : `${Math.round(value).toLocaleString()} ${unit}`;
};

/// The rep target as the program wrote it: a single number or a range, never flattened.
/// A dash stands for a set the program gives no rep target, never an invented count.
export const showReps = (set: SetPrescription | { repMin: number | null; repMax: number | null }): string =>
  'repsText' in set && set.repsText?.trim() ? set.repsText
    : set.repMin === null ? '—'
      : set.repMin === set.repMax || set.repMax === null ? String(set.repMin) : `${set.repMin}–${set.repMax}`;

export const showRpe = (rpe: number | null): string => {
  if (rpe === null) return '—';
  const rir = Math.round(10 - rpe);
  return `${rir} RIR`;
};

export const showRir = (rir: number | string | null): string => {
  if (rir === null || rir === undefined || rir === '') return '—';
  if (String(rir).trim() === '5+') return '5+ RIR';
  const parsed = typeof rir === 'number' ? rir : Number(rir);
  if (!Number.isFinite(parsed)) return String(rir);
  return `${Math.round(parsed)} RIR`;
};

export const showActualRir = (rir: string | null | undefined, rpe: number | null): string =>
  rir === null || rir === undefined || rir === '' ? showRpe(rpe) : showRir(rir);

/// Estimates 1RM using the scientific Epley equation with optional RIR adjustment.
/// When effort (RPE >= 6) is known, reps are adjusted to failure (reps + (10 - RPE)).
/// When RPE is absent, the completed reps are taken as performed.
/// Caps at 12 effective reps where the Epley relationship is valid.
export const calculateEstimated1Rm = (weightKg: number | null, reps: number | null, rpe?: number | null, rir?: string | null): number | null => {
  if (rpe == null && rir?.trim()) {
    // 5+, or a logged count past 4, is a lower bound: not an unrated set taken to failure.
    if (rir.trim() === '5+') return null;
    const reserve = Number(rir);
    if (reserve >= 0 && Math.round(reserve) > 4) return null;
    if (reserve >= 0 && reserve <= 4) rpe = 10 - Math.round(reserve);
  }
  if (weightKg === null || reps === null) return null;
  if (weightKg <= 0 || reps <= 0) return null;
  let total: number;
  if (rpe !== undefined && rpe !== null) {
    if (rpe < 6) return null;
    total = reps + (10 - rpe);
  } else {
    total = reps;
  }
  // A single taken at face value (to failure, or unrated) is the max itself.
  if (reps === 1 && (rpe === undefined || rpe === null || rpe === 10)) return weightKg;
  return total > 12 ? null : weightKg * (1 + total / 30);
};

/// Minutes and seconds, for a clock the user is watching rather than reading.
export const showClock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.max(0, seconds) % 60).padStart(2, '0')}`;

/// "1 set", "3 sets": a count that reads correctly at one.
export const showSetCount = (count: number): string => `${count} set${count === 1 ? '' : 's'}`;

/// Workout length: minutes and seconds, gaining an hour field once a session runs past an hour.
export const showDuration = (seconds: number): string => {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const clock = `${String(Math.floor(total / 60) % 60).padStart(hours ? 2 : 1, '0')}:${String(total % 60).padStart(2, '0')}`;
  return hours ? `${hours}:${clock}` : clock;
};

export const completedSets = (session: Session): LoggedSet[] => session.exercises.flatMap(e => e.sets).filter(s => s.done && !s.warmup);

/// Everything ticked off, warm-ups too: what a swap or a switch to another plan would throw away.
export const tickedSets = (exercises: SessionExercise[]): LoggedSet[] => exercises.flatMap(exercise => exercise.sets).filter(set => set.done);
export const countSets = (count: number): string => `${count} logged ${count === 1 ? 'set' : 'sets'}`;

/// Why a workout cannot be saved yet, or null. Unfinished sets never block it: they are left out.
export const finishBlocker = (session: Session): string | null =>
  completedSets(session).length > 0 ? null : 'Complete at least one working set before finishing.';

export const plannedSets = (session: Session): number => session.exercises.reduce((total, e) => total + e.sets.filter(s => !s.warmup).length, 0);

/// The effort the program asks of a set, or null when it states none.
export const targetRirLabel = (set: SetPrescription): string | null => {
  const printed = set.rir?.trim();
  if (printed && /^\d+(?:\.\d+)?(?:\+|\s*(?:[-–—]|to)\s*\d+(?:\.\d+)?)$/i.test(printed)) return `${printed} RIR`;
  return printed && Number.isFinite(Number(printed)) ? `${Math.round(Number(printed))} RIR`
    : set.targetRpe !== null ? `${Math.round(10 - set.targetRpe)} RIR` : null;
};

/** A dash stands for a wholly empty target, rather than preceding an available effort target. */
export const showRepEffortTarget = (reps: string, effort: string | null): string => {
  if (!effort) return reps;
  return reps === '—' ? effort : `${reps} · ${effort}`;
};

export const DEFAULT_EFFORT_TARGET = 'Default 2 RIR';

export const showTarget = (set: SetPrescription, trackRir = true): string => {
  const reps = showReps(set);
  if (!trackRir || set.warmup) return reps;
  const effort = targetRirLabel(set) ?? DEFAULT_EFFORT_TARGET;
  return showRepEffortTarget(reps, effort);
};

export const duration = (session: Session): number => {
  const end = session.finishedAt ? Date.parse(session.finishedAt) : Date.now();
  const openPause = session.pausedAt ? Math.max(0, (end - Date.parse(session.pausedAt)) / 1000) : 0;
  const elapsed = Math.max(0, (end - Date.parse(session.startedAt)) / 1000 - (session.pausedSeconds ?? 0) - openPause);
  return Math.max(1, Math.round(elapsed / 60));
};

export const localDate = (value: string | number | Date): string => {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export function weekDays(offset = 0): Date[] {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) + offset * 7);
  return Array.from({ length: 7 }, (_, i) => { const day = new Date(start); day.setDate(day.getDate() + i); return day; });
}

export const validReps = (value: number | null): boolean =>
  value !== null && Number.isInteger(value) && value > 0 && value <= 1000;

export const formatRest = (seconds: number | null | undefined): string => {
  if (seconds === null || seconds === undefined || seconds === 0) return 'No rest';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m === 0) return `${s}s`;
  if (s === 0) return `${m}m`;
  return `${m}m ${s}s`;
};

export const exerciseRestLabel = (seconds: number): string =>
  seconds === 0 ? formatRest(seconds) : `Rest ${formatRest(seconds)}`;

const STANDARD_REST_SECONDS = [0, 30, 45, 60, 90, 120, 150, 180, 240, 300];

/** As long as the logger's steps go; a plan may still print a longer rest. */
export const LONGEST_REST_SECONDS = 600;
const REST_STEP_SECONDS = 15;

/** The next quarter minute up or down, so a rest off the grid (a plan's 100 s) lands back on it. */
export const steppedRest = (seconds: number, direction: 1 | -1): number => direction === 1
  ? Math.min(LONGEST_REST_SECONDS, (Math.floor(seconds / REST_STEP_SECONDS) + 1) * REST_STEP_SECONDS)
  : Math.max(0, (Math.ceil(seconds / REST_STEP_SECONDS) - 1) * REST_STEP_SECONDS);

export const restOptions = (currentSeconds?: number | null): { value: number; label: string }[] => {
  const values = [...STANDARD_REST_SECONDS];
  if (typeof currentSeconds === 'number' && !values.includes(currentSeconds) && currentSeconds >= 0 && currentSeconds <= 3600) {
    values.push(currentSeconds);
    values.sort((a, b) => a - b);
  }
  return values.map(value => ({
    value,
    label: formatRest(value)
  }));
};
