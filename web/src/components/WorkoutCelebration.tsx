import { useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';
import { prefersReducedMotion } from '../lib/motion';
import { SwipeDismiss } from './ui/SwipeDismiss';

/** A personal best set by the set just logged: what kind of best, then its numbers. */
export type Celebration = { id: number; title: string; exercise: string; figures: string };

/** As long as the stylesheet's --motion-exit. */
const LEAVE_MS = 180;

/** The best being shown: kept on a moment after its time is over, so it can be seen to leave. */
function useStanding(celebration: Celebration | null) {
  const [shown, setShown] = useState(celebration);
  if (celebration && celebration !== shown) setShown(celebration);
  const leaving = !celebration && shown !== null;
  useEffect(() => {
    if (!leaving) return;
    const gone = window.setTimeout(() => setShown(null), prefersReducedMotion() ? 0 : LEAVE_MS);
    return () => window.clearTimeout(gone);
  }, [leaving]);
  return { best: celebration ?? shown, leaving };
}

/// Stands in the workout's header for a few seconds after a record set (useAfterLog.ts), over the
/// workout's name and clock: the one place that holds nothing to press or read while logging, so no
/// set moves and no tab or exercise name is covered. The exercise is the one just ticked, so only
/// assistive tech hears its name; the live region stays mounted so each new best is announced.
export function WorkoutCelebration({
  celebration,
  onDismiss = () => {}
}: {
  celebration: Celebration | null;
  onDismiss?: () => void;
}) {
  const { best, leaving } = useStanding(celebration);
  return (
    <div className="workout-celebration-place" role="status" aria-live="polite">
      {best && (
        <SwipeDismiss key={best.id} onDismiss={onDismiss} className="workout-celebration-dismiss">
          <div className="workout-celebration" data-leaving={leaving || undefined}>
            <span className="workout-celebration-icon"><Trophy size={18} aria-hidden="true" /></span>
            <span className="workout-celebration-text">
              <strong>{best.title}</strong>
              <span><span className="sr-only">{best.exercise} · </span>{best.figures}</span>
            </span>
          </div>
        </SwipeDismiss>
      )}
    </div>
  );
}
