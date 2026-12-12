import { useEffect, useRef } from 'react';
import type { SaveQueue } from '../lib/queue';
import { workoutDrainDelay } from '../lib/workoutDrainDelay';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';

/// Sends the durable workout queue after a short pause so a lifter's typing becomes one request.
/// A pause still waiting when the page is hidden or the sheet closes is sent at once, so leaving
/// never strands an edit the watch and other devices are waiting for.
export function useWorkoutDrainSchedule({ online, recovery, queue, drain, immediate = false }: {
  online: boolean;
  recovery: WorkoutRecoveryRecord | null;
  queue: SaveQueue;
  drain: () => Promise<void>;
  immediate?: boolean;
}) {
  const pending = useRef<(() => void) | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The timer is armed by durable work and the connection only. Callers recreate `drain` on every
  // render, and re-arming on that would resend a start the server refused (409/410) in a loop.
  const latestDrain = useRef(drain);
  latestDrain.current = drain;

  const cancel = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pending.current = null;
  };

  useEffect(() => {
    if (!online || !recovery || (!recovery.pendingStart && !recovery.operations.length) || recovery.conflict) {
      cancel();
      return;
    }
    const send = () => {
      if (pending.current !== send) return;
      cancel();
      queue.push('workout', () => latestDrain.current());
    };
    pending.current = send;
    timerRef.current = setTimeout(send, immediate ? 0 : workoutDrainDelay(recovery));
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [online, recovery, queue, immediate]);

  useEffect(() => {
    const flush = () => pending.current?.();
    const flushWhenHidden = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', flushWhenHidden);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', flushWhenHidden);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  return cancel;
}
