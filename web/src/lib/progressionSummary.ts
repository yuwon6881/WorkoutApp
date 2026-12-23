import type { NutritionTrainingContext, Session, SessionExercise } from '../types';

export type ProgressionSummary = {
  mode: 'normal' | 'conservative' | 'preservation';
  goal: string | null;
  label: string;
  reason: string;
  nutritionStatus: 'fresh' | 'cached' | 'stale' | 'unconfirmed' | 'absent';
};

const CACHE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// Mirrors NutritionContextService.UnplannedLossPercent: a maintenance or gain goal that is losing
// weight this fast has an unplanned deficit and gets the same protection as a planned cut.
const UNPLANNED_LOSS_PERCENT = 0.5;

function isUnplannedLoss(observed: number | null | undefined): observed is number {
  return observed != null && Number.isFinite(observed) && observed >= UNPLANNED_LOSS_PERCENT;
}
type ProgressionMode = ProgressionSummary['mode'];

function knownMode(value: string | null | undefined): ProgressionMode | null {
  return value === 'normal' || value === 'conservative' || value === 'preservation' ? value : null;
}

function storedMode(exercise: SessionExercise): ProgressionMode | null {
  const exerciseMode = exercise.progression?.mode ?? exercise.progression?.progressionMode;
  const modes = [
    knownMode(exerciseMode),
    ...exercise.sets.map(set => knownMode(set.suggestion?.progressionMode))
  ].filter((mode): mode is ProgressionMode => mode !== null);
  if (modes.includes('preservation')) return 'preservation';
  if (modes.includes('conservative')) return 'conservative';
  return modes[0] ?? null;
}

function nutritionFreshAtWorkoutStart(session: Session): boolean {
  const context = session.nutritionContext;
  if (!context?.confirmed || !context.retrievedAt) return false;
  const retrievedAt = Date.parse(context.retrievedAt);
  const startedAt = Date.parse(session.startedAt);
  const age = startedAt - retrievedAt;
  return Number.isFinite(age) && age >= 0 && age <= CACHE_WINDOW_MS;
}

function qualifiedObservedLoss(context: NutritionTrainingContext): number | null {
  const observed = context.observedWindowDays != null && context.observedWindowDays >= 14
    ? context.observedLossRatePercent
    : null;
  return observed != null && Number.isFinite(observed) ? observed : null;
}

/** Mirrors the server: on an active cut a qualified scale trend outranks the planned rate. */
function decidingRate(context: NutritionTrainingContext): number | null {
  const observed = qualifiedObservedLoss(context);
  if (context.phaseComplete || context.effectiveGoal !== 'lose') return observed;
  const target = context.targetRatePercent;
  return observed ?? (target != null && Number.isFinite(target) ? target : null);
}

function nutritionMode(session: Session): ProgressionMode {
  const context = session.nutritionContext;
  if (!context?.confirmed) return 'normal';

  const rate = decidingRate(context);
  if (context.phaseComplete || context.effectiveGoal !== 'lose') {
    return isUnplannedLoss(rate) ? 'conservative' : 'normal';
  }
  if (rate == null || rate <= 0) return 'normal';
  return rate >= 0.75 ? 'preservation' : 'conservative';
}

function nutritionStatus(session: Session, isFresh: boolean): ProgressionSummary['nutritionStatus'] {
  const context = session.nutritionContext;
  if (!context) return 'absent';
  if (!isFresh) return context.confirmed || context.cached ? 'stale' : 'unconfirmed';
  return context.cached ? 'cached' : 'fresh';
}

function displayGoal(goal: string | null | undefined): string | null {
  if (!goal) return null;
  const normalized = goal.toLowerCase();
  if (normalized === 'gain') return 'Gain';
  if (normalized === 'lose') return 'Loss';
  if (normalized === 'maintain') return 'Maintenance';
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

/// What each mode does to the targets, in the lifter's words. Both slower modes ask for the top of
/// the range twice before the load goes up (README, "calorie deficit").
const MODE_EFFECT: Record<ProgressionMode, string> = {
  normal: 'Targets follow your recorded reps and effort.',
  conservative: 'Weight goes up after you reach the top of the range twice.',
  preservation: 'You repeat each new rep once before adding another, and weight goes up after you reach the top of the range twice.'
};

/// The bodyweight evidence behind the mode. The label already names the goal, and where that goal
/// came from is told separately, so this speaks only when a trend decided or changed something.
function bodyweightEvidence(mode: ProgressionMode, goal: string | null, rate: number | null, phaseComplete: boolean): string | null {
  if (goal !== 'Loss') {
    return goal !== null && mode === 'conservative' && rate != null ? `Your weigh-ins show a loss of ${rate.toFixed(2)}% a week.` : null;
  }
  if (phaseComplete) {
    return mode === 'conservative' && rate != null
      ? `Your loss phase is complete, but your weigh-ins still show a loss of ${rate.toFixed(2)}% a week.`
      : 'Your loss phase is complete.';
  }
  if (rate == null) return 'No weekly loss rate is available yet.';
  if (rate <= 0) return 'Your weigh-ins show no weekly loss.';
  return `Your loss rate is ${rate.toFixed(2)}% a week.`;
}

export function getProgressionSummary(session: Session): ProgressionSummary | null {
  const nutrition = session.nutritionContext;
  const hasStoredMode = session.exercises.some(exercise => storedMode(exercise) !== null);
  const isFresh = nutritionFreshAtWorkoutStart(session);
  const status = nutritionStatus(session, isFresh);

  // Stored suggestions are the session's historical decision. Only use the frozen context as a
  // fallback when no suggestion was saved, and never make a stale context look active.
  const storedModes = session.exercises.map(storedMode).filter((mode): mode is ProgressionMode => mode !== null);
  const mode = storedModes.includes('preservation')
    ? 'preservation'
    : storedModes.includes('conservative')
      ? 'conservative'
      : storedModes[0] ?? (isFresh ? nutritionMode(session) : 'normal');

  if (!hasStoredMode && !nutrition) return null;
  const goal = isFresh ? displayGoal(nutrition?.effectiveGoal) : null;
  const rate = nutrition && isFresh ? decidingRate(nutrition) : null;
  const modeName = mode === 'preservation'
    ? 'Preservation progression'
    : mode === 'conservative'
      ? 'Conservative progression'
      : 'Normal progression';
  const evidence = bodyweightEvidence(mode, goal, rate, nutrition?.phaseComplete ?? false);

  return {
    mode,
    goal,
    label: goal ? `${goal} goal · ${modeName}` : modeName,
    reason: [evidence, MODE_EFFECT[mode]].filter(Boolean).join(' '),
    nutritionStatus: status
  };
}
