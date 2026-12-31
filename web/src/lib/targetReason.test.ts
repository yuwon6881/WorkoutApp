import { describe, expect, it } from 'vitest';
import { formatTargetDate, shortTargetReason, targetCue } from './targetReason';

describe('shortTargetReason', () => {
  it('condenses verbose carried-over fatigue prose into a few words', () => {
    expect(shortTargetReason(
      "Earlier sets were pushed closer to failure than the session before, so this set's dip reflects carried-over fatigue, not lost strength. Repeat the load for 25 reps."
    )).toBe('Carried-over fatigue');
  });

  it('condenses layoff, retarget, and history reasons cleanly', () => {
    expect(shortTargetReason('Back after 14 days away: repeat your last session before progressing.')).toBe('Back after 14d');
    expect(shortTargetReason('Last time was harder than the target effort: aim for 9 reps at the same load to land on it.')).toBe('Hard last time');
    expect(shortTargetReason('No comparable completed set found for this target. Check the set number and technique.')).toBe('No prior match');
    expect(shortTargetReason('Last time was easy.')).toBe('Last time was easy');
    expect(shortTargetReason('Same prescription as the set before it: start no heavier than that set, and add load once it moves up.')).toBe('Matches earlier set');
    expect(shortTargetReason('Same prescription and load as the set before it: aim for no more reps than that set, and add reps once it moves up.')).toBe('Matches earlier set');
    expect(shortTargetReason('Later sets showed more reps at the same resistance than this set\'s own effort implied. Repeat the load.')).toBe('Later sets went better');
    expect(shortTargetReason('A later set was heavier at the target effort last time, so this one starts closer to it: aim for 8 reps.')).toBe('Closer to later set');
    expect(shortTargetReason('As many reps as possible: log the reps you get. Moves up with the straight sets before it.')).toBe('Up with straight sets');
    expect(shortTargetReason('As many reps as possible: log the reps you get. Eases off with the straight sets before it.')).toBe('Eased with straight sets');
    expect(shortTargetReason('Ready for more load: repeat 12 reps here until the set before it catches up, then go up together.')).toBe('Waits for earlier set');
    expect(shortTargetReason('Back after 35 days away: 80% of your estimated 1RM, eased for the time off.')).toBe('Back after 35d');
    expect(shortTargetReason('A long custom multi-sentence explanation that does not match any known pattern. It should stay hidden in the card.')).toBeNull();
  });
});

describe('targetCue', () => {
  it('names another gym before the reason, and is the reason in short otherwise', () => {
    const reason = "Nothing to go by at this gym yet: this starts from another gym's sets, so adjust to how it feels here. Back after 40 days away: use a lighter load for the new rep target.";
    expect(targetCue({ reason, fromOtherGym: true })).toBe('From another gym');
    expect(targetCue({ reason: 'Back after 40 days away: use a lighter load for the new rep target.' })).toBe('Back after 40d');
    expect(targetCue(null)).toBeNull();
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
