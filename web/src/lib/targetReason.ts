import type { SetProgressionSuggestion } from '../types';

/// Turns a verbose server progression explanation into a crisp few-word cue for the Targets view,
/// keeping the full explanation available on hover without filling a mobile card with prose.
export function shortTargetReason(reason: string | null | undefined): string | null {
  const text = reason?.trim();
  if (!text) return null;
  const lower = text.toLowerCase();

  if (lower.includes('carried-over fatigue')) return 'Carried-over fatigue';
  const away = lower.match(/back after (\d+) days? away/);
  if (away) return `Back after ${away[1]}d`;
  if (lower.includes('bodyweight adjustment') || lower.includes('nutrition bodyweight')) return 'Bodyweight adjusted';
  if (lower.includes('no comparable') || lower.includes('first time')) return 'No prior match';
  if (lower.includes('prescription changed')) return 'New target';
  if (lower.includes('later sets showed more reps')) return 'Later sets went better';
  if (lower.includes('estimated 1rm')) return 'From est. 1RM';
  if (lower.includes('starts closer to it')) return 'Closer to later set';
  if (lower.includes('with the straight sets before it')) return lower.includes('moves up') ? 'Up with straight sets' : 'Eased with straight sets';
  if (lower.includes('catches up')) return 'Waits for earlier set';
  if (lower.includes('technique set')) return 'Matches straight set';
  if (lower.includes('no actual rpe')) return 'Hold · no RIR';
  if (lower.includes('left more reps')) return 'Room to add load';
  if (lower.includes('no heavier than') || lower.includes('no more reps than')) return 'Matches earlier set';
  if (lower.includes('two hard') || lower.includes('three hard') || lower.includes('lighter')) return 'Lighter load';
  if (lower.includes('harder than') || lower.includes('fell short') || lower.includes('hard exposure')) return 'Hard last time';
  if (lower.includes('add weight') || lower.includes('heavier') || lower.includes('next step')) return 'Increase load';
  if (lower.includes('repeat') || lower.includes('same load') || lower.includes('hold')) return 'Repeat load';

  if (text.length <= 28 && !text.includes('. ')) return text.replace(/\.$/, '');
  return null;
}

/// The cue over a set's target. A start taken from another gym says that first, whatever was then done with it.
export function targetCue(suggestion: Pick<SetProgressionSuggestion, 'reason' | 'fromOtherGym'> | null | undefined): string | null {
  return suggestion?.fromOtherGym ? 'From another gym' : shortTargetReason(suggestion?.reason);
}

/// Formats a target reference date concisely for mobile cards: "5 Oct" in the current year,
/// adding the year only for earlier years.
export function formatTargetDate(sourceDate: string | null | undefined, now = new Date()): string | null {
  if (!sourceDate) return null;
  const parsed = new Date(sourceDate.length === 10 ? `${sourceDate}T00:00` : sourceDate);
  if (!Number.isFinite(parsed.getTime())) return null;
  const sameYear = parsed.getFullYear() === now.getFullYear();
  return parsed.toLocaleDateString(undefined, sameYear
    ? { day: 'numeric', month: 'short' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
}
