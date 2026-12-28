import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { nextPlanQuestion, rememberClosedReview, updatedWorkouts, type PlanReview } from '../lib/planReview';
import type { FinishPlanUpdateInput } from '../lib/finishPlanContract';
import { PlanReviewDialog } from './PlanReviewDialog';
import { useQuietScreen } from './ui/useQuietScreen';

/// Asks about the plan changes of a workout finished on the watch, once the app is open and nothing else is.
/// The shell mounts it only while no workout is under way; `waiting` is a new list with every launch read.
export default function PlanReviewPrompt({ accountId, waiting, online, onUpdated, notify }: {
  accountId: string;
  waiting: string[];
  online: boolean;
  /** The program changed on the server, so what is on screen is read again. */
  onUpdated: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const [review, setReview] = useState<PlanReview | null>(null);
  const [round, setRound] = useState(0);
  const settled = useRef(new Set<string>());
  const quiet = useQuietScreen();
  // Opened once the screen is quiet, and kept open from then on: the dialog itself ends the quiet.
  const [shown, setShown] = useState<string | null>(null);
  const id = review?.workout.id ?? null;
  useEffect(() => { if (id && quiet) setShown(id); }, [id, quiet]);

  useEffect(() => {
    if (!online || waiting.length === 0) return;
    // Answered on another device while the question was open here.
    if (id && waiting.includes(id)) return;
    let current = true;
    nextPlanQuestion(accountId, waiting, settled.current).then(next => { if (current) setReview(next); })
      // Asked again with the next launch read, which every return to the app makes.
      .catch(() => undefined);
    return () => { current = false; };
  }, [accountId, waiting, online, round]);

  const askNext = useCallback(() => { setReview(null); setRound(value => value + 1); }, []);

  // Kept on this device first; the look for the next question sends it, now or once there is a connection.
  const close = useCallback(() => {
    if (!id) return;
    rememberClosedReview(accountId, id);
    notify('Your program stays as it was.');
    askNext();
  }, [accountId, id, notify, askNext]);

  /// Resolves with what went wrong, or null once the program has the changes.
  async function update(input: FinishPlanUpdateInput, mutationId: string): Promise<string | null> {
    if (!review || !id) return null;
    try {
      await api.answerPlanReview(id, { mutationId, planUpdate: input });
    } catch (failure) {
      if (!(failure instanceof ApiError && failure.conflict)) return failure instanceof Error ? failure.message : 'Could not update your program.';
      const next = await api.nextPlanReview().catch(() => null);
      if (next?.workout.id !== id) {
        notify(failure.message);
        setReview(null);
        await onUpdated();
        return null;
      }
      setReview(next);
      return 'Your program changed in the meantime. Check the choices and save again.';
    }
    const count = updatedWorkouts(review.preview.options ?? [], input.selected ?? {});
    notify(`${count} future ${count === 1 ? 'workout' : 'workouts'} updated.`);
    settled.current.add(id);
    askNext();
    await onUpdated();
    return null;
  }

  return review && shown === id
    ? <PlanReviewDialog key={id} review={review} onClose={close} onUpdate={update} />
    : null;
}
