import { useCallback, useRef, useState } from 'react';
import type { Session } from '../types';
import { cacheSessionDetail } from '../lib/sessionDetailLoad';
import { reconcileCompletedDetail, type FinishOptions } from '../lib/optimisticFinish';
import type { AppState } from './useApp';

type CompletionApp = Pick<AppState, 'data' | 'online' | 'unconfirmed' | 'recovery' | 'queue' | 'setActiveWorkout' | 'setRecovery' | 'reload'>;

/// Deterministic completion modal and navigation state. Opening the summary optimistically closes
/// the workout sheet and shows the completion modal in the same render batch, while durable sync
/// finishes in the background and upgrades the modal in place (or reopens the workout on conflict).
export function useWorkoutCompletion({
  app,
  training,
  setTraining,
  setReviewRecovery,
  setToast,
  markOpenedRecovery
}: {
  app: CompletionApp;
  training: boolean;
  setTraining: (open: boolean) => void;
  setReviewRecovery: (review: boolean) => void;
  setToast: (message: string) => void;
  markOpenedRecovery: (sessionId: string) => void;
}) {
  const [detail, setDetail] = useState<Session | null>(null);
  // The session just finished, so its summary opens as a result rather than a history entry.
  const [finishedId, setFinishedId] = useState<string | null>(null);
  const optimisticFinished = useRef(new Set<string>());
  const latestApp = useRef(app);
  latestApp.current = app;
  const latestTraining = useRef(training);
  latestTraining.current = training;

  const onWorkoutFinish = useCallback(async (session: Session, options?: FinishOptions) => {
    const currentApp = latestApp.current;
    if (options?.optimistic) {
      optimisticFinished.current.add(session.id);
      markOpenedRecovery(session.id);
      currentApp.setActiveWorkout(null);
      setTraining(false);
      setDetail(session);
      setFinishedId(session.id);
      setToast(currentApp.online && !currentApp.unconfirmed
        ? 'Workout finished. Saving…'
        : 'Saved on this device. Will sync when online.');
      return;
    }

    const accountId = currentApp.data?.account.id;
    if (accountId) cacheSessionDetail(session, accountId);
    // A pending finish the user reopened (View workout) is confirmed from the open sheet, so it
    // closes the sheet and opens its summary like a direct finish rather than updating in place.
    const wasOptimistic = optimisticFinished.current.delete(session.id) && !latestTraining.current;
    if (!wasOptimistic) currentApp.queue.clear();
    currentApp.setActiveWorkout(null);
    if (currentApp.recovery?.sessionId === session.id) currentApp.setRecovery(null);
    if (!wasOptimistic) setTraining(false);
    setDetail(current => reconcileCompletedDetail(current, session, wasOptimistic));
    if (!wasOptimistic) setFinishedId(session.id);
    setToast('Workout saved.');
    await currentApp.reload();
  }, [markOpenedRecovery, setTraining, setToast]);

  const onWorkoutSaved = useCallback((saved: Session) => {
    if (optimisticFinished.current.has(saved.id)) return;
    latestApp.current.setActiveWorkout(saved);
  }, []);

  const onFinishInterrupted = useCallback((sessionId: string, message: string, options?: { reviewRecovery?: boolean }) => {
    optimisticFinished.current.delete(sessionId);
    setDetail(current => current?.id === sessionId ? null : current);
    setFinishedId(current => current === sessionId ? null : current);
    if (options?.reviewRecovery) setReviewRecovery(true);
    setTraining(true);
    setToast(message);
  }, [setReviewRecovery, setTraining, setToast]);

  const closeDetail = useCallback(() => {
    setDetail(null);
    setFinishedId(null);
  }, []);

  return {
    detail,
    setDetail,
    finishedId,
    onWorkoutFinish,
    onWorkoutSaved,
    onFinishInterrupted,
    closeDetail
  };
}
