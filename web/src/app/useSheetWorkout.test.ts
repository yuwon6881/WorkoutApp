import { describe, expect, it, vi } from 'vitest';
import type { Bootstrap, Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { deviceWorkout } from './deviceWorkout';

vi.mock('react', () => ({
  useMemo: <T>(read: () => T) => read(),
  useRef: <T>(initial: T) => ({ current: initial }),
  useEffect: (run: () => void) => run(),
  useLayoutEffect: (run: () => void) => run()
}));
const { staysInSheet, useSheetWorkout } = await import('./useSheetWorkout');

const session = (id: string): Session => ({ id, name: 'Upper A', active: true, revision: 1, exercises: [], finishedAt: null } as unknown as Session);
const kept = (pendingStart?: boolean): WorkoutRecoveryRecord =>
  ({ accountId: 'acc', sessionId: 'offline', draft: session('offline'), operations: [], conflict: false, pendingStart } as unknown as WorkoutRecoveryRecord);
const elsewhere = { account: { id: 'acc' }, activeWorkout: session('watch') } as unknown as Bootstrap;

describe('the workout in an open sheet', () => {
  it('stays the one started offline when another turns out to be open on the server', () => {
    const record = kept(true);
    const stays = staysInSheet(record, true, 'offline');
    expect(stays).toBe(true);
    expect(deviceWorkout(elsewhere, record, stays)).toMatchObject({ session: record.draft, open: record.draft });
  });

  it('stays through the moment the server has just taken it', () => {
    expect(staysInSheet(kept(false), true, 'offline')).toBe(true);
  });

  it('lets the other one be opened once the sheet is closed, or when it is already the one shown', () => {
    expect(staysInSheet(kept(true), false, null)).toBe(false);
    expect(staysInSheet(kept(true), true, 'watch')).toBe(false);
  });

  it('closes once a launch read finds the workout over, as when the watch finished it', () => {
    const closeSheet = vi.fn();
    useSheetWorkout(elsewhere, null, true, false, closeSheet);
    useSheetWorkout(null, kept(), true, false, closeSheet);
    const over = { account: { id: 'acc' }, activeWorkout: null } as unknown as Bootstrap;
    useSheetWorkout(over, null, false, false, closeSheet);
    expect(closeSheet).not.toHaveBeenCalled();

    useSheetWorkout(over, null, true, false, closeSheet);
    expect(closeSheet).toHaveBeenCalledOnce();
  });

  it('leaves a workout started online to the server, as before', () => {
    expect(staysInSheet(kept(undefined), true, 'offline')).toBe(false);
    expect(staysInSheet(null, true, null)).toBe(false);
  });
});
