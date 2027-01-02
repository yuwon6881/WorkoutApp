import { Trophy } from 'lucide-react';
import { SwipeDismiss } from './ui/SwipeDismiss';

/** A personal best set by the set just logged: what kind of best, then its numbers. */
export type Celebration = { id: number; title: string; exercise: string; figures: string };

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
  return (
    <div className="workout-celebration-place" role="status" aria-live="polite">
      {celebration && (
        <SwipeDismiss onDismiss={onDismiss} className="workout-celebration-dismiss">
          <div className="workout-celebration" key={celebration.id}>
            <span className="workout-celebration-icon"><Trophy size={18} aria-hidden="true" /></span>
            <span className="workout-celebration-text">
              <strong>{celebration.title}</strong>
              <span><span className="sr-only">{celebration.exercise} · </span>{celebration.figures}</span>
            </span>
          </div>
        </SwipeDismiss>
      )}
    </div>
  );
}
