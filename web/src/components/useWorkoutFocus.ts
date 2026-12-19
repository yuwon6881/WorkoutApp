import { useEffect, useRef } from 'react';
import type { Session } from '../types';
import { api } from '../lib/api';
import { serverNow } from '../lib/serverClock';
import { exerciseIndexById, isNewerFocus } from '../lib/workoutFocus';
import { applyRemoteFocus } from '../lib/workoutLiveMerge';
import { saveNavigation, type WorkoutRecoveryRecord } from '../lib/workoutRecovery';

const FOCUS_DEBOUNCE_MS = 140;

type PendingFocus = { sessionId: string; exerciseId: string; occurredAt: string; seq: number };

/** Keeps the focused exercise in local recovery and syncs it to the server with last-writer-wins timestamps. */
export function useWorkoutFocus(args: {
  accountId: string;
  sessionId: string;
  draft: Session;
  online: boolean;
  disabled: boolean;
  setActiveIndex: (index: number) => void;
  reportRecovery: (record: WorkoutRecoveryRecord | null) => void;
}) {
  const latest = useRef(args);
  latest.current = args;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<PendingFocus | null>(null);
  const lastSeq = useRef(0);

  const sendFocus = (item: PendingFocus) => {
    const cur = latest.current;
    if (!cur.online || cur.disabled || cur.sessionId !== item.sessionId) return;
    void api.setWorkoutFocus(item.sessionId, { exerciseId: item.exerciseId, occurredAt: item.occurredAt })
      .then(async response => {
        if (item.seq !== lastSeq.current || latest.current.sessionId !== item.sessionId) return;
        if (!response.activeExerciseId || !response.activeExerciseUpdatedAt || !isNewerFocus(response.activeExerciseUpdatedAt, item.occurredAt)) return;
        const updated = await applyRemoteFocus(cur.accountId, item.sessionId, response.activeExerciseId, response.activeExerciseUpdatedAt);
        if (!updated || item.seq !== lastSeq.current) return;
        latest.current.reportRecovery(updated);
        const index = exerciseIndexById(updated.draft, response.activeExerciseId);
        if (index >= 0) latest.current.setActiveIndex(index);
      })
      .catch(() => undefined);
  };

  const flush = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const item = pending.current;
    pending.current = null;
    if (item) sendFocus(item);
  };

  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      flush();
    };
  }, []);

  return function selectExercise(index: number) {
    const { accountId, sessionId, draft, setActiveIndex, reportRecovery } = latest.current;
    const exercise = draft.exercises[index];
    setActiveIndex(index);
    const occurredAt = new Date(serverNow()).toISOString();
    void saveNavigation(accountId, sessionId, { activeIndex: index, activeExerciseUpdatedAt: occurredAt })
      .then(record => reportRecovery(record))
      .catch(() => undefined);
    if (!exercise) return;
    if (timer.current) clearTimeout(timer.current);
    const item: PendingFocus = { sessionId, exerciseId: exercise.id, occurredAt, seq: ++lastSeq.current };
    pending.current = item;
    timer.current = setTimeout(() => {
      timer.current = null;
      if (pending.current === item) pending.current = null;
      sendFocus(item);
    }, FOCUS_DEBOUNCE_MS);
  };
}
