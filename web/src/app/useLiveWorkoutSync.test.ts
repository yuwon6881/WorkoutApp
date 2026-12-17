import { describe, expect, it } from 'vitest';
import { liveSyncDelay, liveSyncHolds, nextHoldDelay } from './useLiveWorkoutSync';

describe('waiting on the server for another device', () => {
  it('holds while somebody could see the change, and lets a quiet workout be asked on a timer', () => {
    expect(liveSyncHolds(true, false)).toBe(true);
    expect(liveSyncHolds(false, true)).toBe(true);
    expect(liveSyncHolds(false, false)).toBe(false);
    expect(liveSyncHolds(true, true, 10 * 60_000)).toBe(false);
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
    expect(liveSyncDelay(true, false, false)).toBe(2_000);
    expect(liveSyncDelay(true, true, true)).toBe(10_000);
  });

  it('keeps going behind the lock screen only in the Android app', () => {
    expect(liveSyncDelay(false, true, false)).toBe(10_000);
    expect(liveSyncDelay(false, false, false)).toBeNull();
  });

  it('eases off a workout nobody has touched, and lets a forgotten one go behind the lock screen', () => {
    const minutes = (value: number) => value * 60_000;
    expect(liveSyncDelay(true, true, false, minutes(9))).toBe(2_000);
    expect(liveSyncDelay(true, true, false, minutes(10))).toBe(15_000);
    expect(liveSyncDelay(false, true, false, minutes(10))).toBe(60_000);
    expect(liveSyncDelay(false, true, false, minutes(60))).toBeNull();
    // On screen it never stops altogether: a phone on the bench still shows what the watch logs.
    expect(liveSyncDelay(true, false, false, minutes(60))).toBe(60_000);
  });
});
