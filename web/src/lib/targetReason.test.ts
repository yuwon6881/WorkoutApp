import { describe, expect, it } from 'vitest';
import { formatTargetDate, shortTargetReason } from './targetReason';

describe('shortTargetReason', () => {
  it('condenses verbose carried-over fatigue prose into a few words', () => {
    expect(shortTargetReason(
      "Earlier sets were pushed closer to failure than the session before, so this set's dip reflects carried-over fatigue, not lost strength. Repeat the load for 25 reps."
    )).toBe('Carried-over fatigue');
  });

  it('condenses layoff, retarget, and history reasons cleanly', () => {
    expect(shortTargetReason('Back after 14 days away: repeat your last session before progressing.')).toBe('Back after 14d');
    expect(shortTargetReason('Last time was harder than the target effort: aim for 9 reps at the same load to land on it.')).toBe('Hard last time');
    expect(shortTargetReason('No comparable completed set found for this target. Check the gym, set number and technique.')).toBe('No prior match');
    expect(shortTargetReason('Last time was easy.')).toBe('Last time was easy');
    expect(shortTargetReason('Same prescription as the set before it: start no heavier than that set, and add load once it moves up.')).toBe('Matches earlier set');
    expect(shortTargetReason('Same prescription and load as the set before it: aim for no more reps than that set, and add reps once it moves up.')).toBe('Matches earlier set');
    expect(shortTargetReason('A long custom multi-sentence explanation that does not match any known pattern. It should stay hidden in the card.')).toBeNull();
  });
});

describe('formatTargetDate', () => {
  it('omits the year for dates in the current year and keeps it for earlier years', () => {
    const now = new Date('2026-12-14T10:00:00Z');
    const sameYear = formatTargetDate('2026-10-05T10:00:00Z', now);
    const priorYear = formatTargetDate('2025-10-05T10:00:00Z', now);
    expect(sameYear).toBeTruthy();
    expect(sameYear).not.toContain('2026');
    expect(priorYear).toContain('2025');
    expect(formatTargetDate('not-a-date', now)).toBeNull();
  });
});
