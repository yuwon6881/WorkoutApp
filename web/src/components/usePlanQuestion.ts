import { useCallback, useEffect, useRef, useState } from 'react';
import { nextPlanQuestion, type PlanReview } from '../lib/planReview';
import { useQuietScreen } from './ui/useQuietScreen';

/// The next question about a workout finished on the watch, or null. It is read only while the screen is quiet and
/// shown at once, so what it offers is never older than an edit just made in the program editor.
export function usePlanQuestion(accountId: string, waiting: string[], online: boolean) {
  const [review, setReview] = useState<PlanReview | null>(null);
  const [round, setRound] = useState(0);
  const settled = useRef(new Set<string>());
  /** The list last answered with nothing to ask, so closing every later dialog does not ask again. */
  const nothingIn = useRef<string[] | null>(null);
  const quiet = useQuietScreen();
  const id = review?.workout.id ?? null;
  const open = id !== null;

  // Answered on another device while the question was open here.
  useEffect(() => { if (id && !waiting.includes(id)) setReview(null); }, [id, waiting]);

  useEffect(() => {
    if (open || !quiet || !online || waiting.length === 0 || nothingIn.current === waiting) return;
    let current = true;
    nextPlanQuestion(accountId, waiting, settled.current).then(next => {
      if (!current) return;
      if (!next) nothingIn.current = waiting;
      setReview(next);
    })
      // Asked again with the next launch read, which every return to the app makes.
      .catch(() => undefined);
    return () => { current = false; };
  }, [accountId, waiting, online, quiet, open, round]);

  const askNext = useCallback(() => { nothingIn.current = null; setReview(null); setRound(value => value + 1); }, []);
  /** Answered here, whatever an earlier launch read still lists. */
  const settle = useCallback((answered: string) => { settled.current.add(answered); }, []);

  return { review, setReview, askNext, settle };
}
