import { useCallback, useRef, useState } from 'react';
import type { Session } from '../types';
import { cacheSessionDetail } from '../lib/sessionDetailLoad';
import { reconcileCompletedDetail, type FinishOptions } from '../lib/optimisticFinish';
import type { AppState } from './useApp';

type CompletionApp = Pick<AppState, 'data' | 'offline' | 'unconfirmed' | 'recovery' | 'queue' | 'setActiveWorkout' | 'setRecovery' | 'reloadAfterChange'>;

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
      // The summary itself says when the finish has to wait for a connection.
      if (!currentApp.offline && !currentApp.unconfirmed) setToast('Workout finished. Saving…');
      return;
    }

    const accountId = currentApp.data?.account.id;
    if (accountId) cacheSessionDetail(session, accountId);
    // A pending finish the user reopened (View workout) is confirmed from the open sheet, so it
    // closes the sheet and opens its summary like a direct finish rather than updating in place.
    // A finish sent in the background was shown when it was made, maybe before the app was reopened,
    // so its summary must not come up over whatever is being read now.
    const shownHere = optimisticFinished.current.delete(session.id) || options?.background === true;
    const wasOptimistic = shownHere && !latestTraining.current;
    if (!wasOptimistic) currentApp.queue.clear();
    currentApp.setActiveWorkout(null);
    if (currentApp.recovery?.sessionId === session.id) currentApp.setRecovery(null);
    if (!wasOptimistic) setTraining(false);
    setDetail(current => reconcileCompletedDetail(current, session, wasOptimistic));
    if (!wasOptimistic) setFinishedId(session.id);
    setToast('Workout saved.');
    // A launch read already on its way may have begun before the finish, and would leave it out of Overview.
    await currentApp.reloadAfterChange();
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
