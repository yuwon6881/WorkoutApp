import { describe, expect, it } from 'vitest';
import { liveSyncDelay } from './useLiveWorkoutSync';

describe('how often an open workout looks for other devices', () => {
  it('asks every couple of seconds while on screen, and less often after a failure', () => {
    expect(liveSyncDelay(true, false, false)).toBe(2_000);
    expect(liveSyncDelay(true, true, true)).toBe(10_000);
  });

  it('keeps going behind the lock screen only in the Android app', () => {
    expect(liveSyncDelay(false, true, false)).toBe(10_000);
    expect(liveSyncDelay(false, false, false)).toBeNull();
  });
});
