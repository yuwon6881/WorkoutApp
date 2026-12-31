import { useEffect, useRef } from 'react';
import { LiftLoader } from './ui/LiftLoader';

/// Says that a swap or a restore is on its way, floating where a personal best does so the sets stay
/// put. The page under it waits (WorkoutEditor.tsx), since the answer replaces the workout.
export function WorkoutListChange({ message }: { message: string }) {
  const waited = useRef(false);
  useEffect(() => {
    if (message) { waited.current = true; return; }
    if (!waited.current) return;
    waited.current = false;
    // The page could not hold focus while it waited; the keyboard carries on from the exercise's menu.
    if (document.activeElement?.closest('.workout-sheet .button, .workout-sheet input, .workout-sheet textarea')) return;
    document.querySelector<HTMLButtonElement>('.workout-action-pills .ui-menu-trigger')?.focus({ preventScroll: true });
  }, [message]);
  return <div className="workout-celebration-anchor" role="status" aria-live="polite">
    {message && <div className="workout-list-change"><LiftLoader size="sm" />{message}</div>}
  </div>;
}
