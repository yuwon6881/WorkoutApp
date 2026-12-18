import { describe, expect, it } from 'vitest';
import { liveSyncDelay, liveSyncHolds, nextHoldDelay } from './useLiveWorkoutSync';

describe('waiting on the server for another device', () => {
  it('holds while somebody could see the change, and lets a quiet workout be asked on a timer', () => {
    expect(liveSyncHolds(true)).toBe(true);
    expect(liveSyncHolds(false)).toBe(false);
    expect(liveSyncHolds(true, 10 * 60_000)).toBe(false);
  });

  it('asks again at once, but never without pause when answers come back unheld', () => {
    expect(nextHoldDelay(false, 0)).toBeLessThanOrEqual(100);
    expect(nextHoldDelay(false, 3)).toBe(300);
    expect(nextHoldDelay(false, 6)).toBeNull();
    expect(nextHoldDelay(true, 0)).toBeNull();
  });
});

describe('how often an open workout looks for other devices', () => {
  it('asks every couple of seconds while on screen, and less often after a failure', () => {
    expect(liveSyncDelay(true, false)).toBe(2_000);
    expect(liveSyncDelay(true, true)).toBe(10_000);
  });

  it("leaves a hidden page to the Android app's own follow behind the lock screen", () => {
    expect(liveSyncDelay(false, false)).toBeNull();
    expect(liveSyncDelay(false, true)).toBeNull();
  });

  it('backs off after repeated unheld answers without slowing the first few replies', () => {
    expect(liveSyncDelay(true, false, 0, 5)).toBe(2_000);
    expect(liveSyncDelay(true, false, 0, 6)).toBe(15_000);
    expect(liveSyncDelay(true, true, 0, 6)).toBe(15_000);
    expect(liveSyncDelay(false, false, 0, 6)).toBeNull();
  });

  it('eases off a workout nobody has touched', () => {
    const minutes = (value: number) => value * 60_000;
    expect(liveSyncDelay(true, false, minutes(9))).toBe(2_000);
    expect(liveSyncDelay(true, false, minutes(10))).toBe(15_000);
    // On screen it never stops altogether: a phone on the bench still shows what the watch logs.
    expect(liveSyncDelay(true, false, minutes(60))).toBe(60_000);
  });
});
