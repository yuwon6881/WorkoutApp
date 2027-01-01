import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { Bootstrap } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { deviceWorkout } from './deviceWorkout';

/// The workout on this device and the server's open one, as `deviceWorkout` reads them, with one thing the
/// two alone cannot say: a workout started offline stays in the sheet it is being trained in. Reconnecting
/// can bring news of another one opened meanwhile on the watch, and the open sheet must not turn into that
/// one between two sets. Closing the sheet offers both again. `closeSheet` runs once the workout in an open
/// sheet is gone, as when a launch read finds that the watch finished it.
export function useSheetWorkout(
  data: Bootstrap | null, recovery: WorkoutRecoveryRecord | null, training: boolean, reviewing: boolean, closeSheet: () => void
) {
  const inSheet = useRef<string | null>(null);
  const kept = staysInSheet(recovery, training, inSheet.current);
  // The same answer until one of these changes, so a page showing it is not drawn again for nothing.
  const workout = useMemo(() => deviceWorkout(data, recovery, reviewing || kept), [data, recovery, reviewing || kept]);
  const shownId = training ? workout.session?.id ?? null : null;
  useLayoutEffect(() => { inSheet.current = shownId; }, [shownId]);
  const emptied = training && !workout.session;
  useEffect(() => { if (emptied) closeSheet(); }, [emptied, closeSheet]);
  return workout;
}

export function staysInSheet(recovery: WorkoutRecoveryRecord | null, training: boolean, shownId: string | null): boolean {
  // Still set, as false, once the server has it: that answer and the server's open workout may not land together.
  return training && recovery?.pendingStart !== undefined && recovery.sessionId === shownId;
}
