import type { LoggedSet, PercentBandLoads, Session, SessionExercise, SetProgressionSuggestion } from '../types';

/// Where in a printed %1RM band (such as 85-90%) the workout aims. The server works the load out at
/// the middle; the lifter may choose either end for the session, as they choose a printed rest range.
export type LoadBand = 'lower' | 'middle' | 'upper';

const PREFIX: Record<LoadBand, string> = {
  lower: 'Lower end of the band: ',
  middle: 'Middle of the band: ',
  upper: 'Upper end of the band: '
};
const ANY_PREFIX = /^(?:Lower end|Middle|Upper end) of the band: /;

export function bandLoadKg(ends: PercentBandLoads, band: LoadBand): number {
  return band === 'lower' ? ends.lowerKg : band === 'upper' ? ends.upperKg : ends.middleKg;
}

const same = (left: number, right: number) => Math.abs(left - right) < 1e-4;

/// True when any set in the session was prescribed from a band (drives whether the choice is shown).
export function sessionHasLoadBand(exercises: readonly SessionExercise[]): boolean {
  return exercises.some(exercise => exercise.sets.some(set => set.suggestion?.percentBand));
}

function suggestionAt(suggestion: SetProgressionSuggestion, band: LoadBand): SetProgressionSuggestion {
  const ends = suggestion.percentBand!;
  return {
    ...suggestion,
    suggestedLoadKg: bandLoadKg(ends, band),
    reason: ANY_PREFIX.test(suggestion.reason) ? suggestion.reason.replace(ANY_PREFIX, PREFIX[band]) : suggestion.reason
  };
}

function mapBandedSets(session: Session, map: (set: LoggedSet, ends: PercentBandLoads) => LoggedSet): Session {
  let changed = false;
  const exercises = session.exercises.map(exercise => {
    let exerciseChanged = false;
    const sets = exercise.sets.map(set => {
      const ends = set.suggestion?.percentBand;
      if (!ends) return set;
      const next = map(set, ends);
      if (next !== set) exerciseChanged = true;
      return next;
    });
    if (!exerciseChanged) return exercise;
    changed = true;
    return { ...exercise, sets };
  });
  return changed ? { ...session, exercises } : session;
}

/// The session as the logger shows it: each banded set's target names the chosen end's weight and
/// says which end it is. Every end comes from the band itself, so applying it twice changes nothing.
export function withLoadBandTargets(session: Session, band: LoadBand): Session {
  return mapBandedSets(session, set => {
    const next = suggestionAt(set.suggestion!, band);
    return next.suggestedLoadKg === set.suggestion!.suggestedLoadKg && next.reason === set.suggestion!.reason
      ? set : { ...set, suggestion: next };
  });
}

/// Moves each unlogged banded set still holding one of its band's weights to the chosen end. A
/// weight the lifter typed, or one the live adjustment moved off the band, is theirs and stays.
/// Returns the same session when nothing moves.
export function reaimLoadBand(session: Session, band: LoadBand): Session {
  return mapBandedSets(session, (set, ends) => {
    if (set.done || set.warmup || set.weightKg === null) return set;
    const holdsBand = [ends.lowerKg, ends.middleKg, ends.upperKg].some(load => same(load, set.weightKg!));
    const target = bandLoadKg(ends, band);
    return holdsBand && !same(set.weightKg, target) ? { ...set, weightKg: target } : set;
  });
}
