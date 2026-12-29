import type { RestState } from '../lib/restTimer';
import { REST_OVER_MS, restPhase } from '../lib/restDisplay';
import { useVisibleClock } from '../lib/useVisibleClock';
import { useWindowTier } from '../lib/breakpoints';
import { isPlanChangeNotice } from '../lib/planChange';
import type { NextUp } from '../lib/workoutLogging';
import type { RestAction } from '../types';
import { Button } from './ui/Button';
import { WorkoutLogAction, WorkoutNextExercise } from './WorkoutLogAction';
import { WorkoutRestDock } from './WorkoutRestDock';
import {InlineError} from './ui/InlineError';

/// The bottom of the sheet, where a running rest counts down (WorkoutRestDock.tsx). On a phone it is
/// the thumb zone and always holds the next thing to do: that rest, else the set to log, else the
/// exercise still to do. Wider layouts log with each set's own tick instead. Once every working
/// set is logged it holds the way to finish. A workout without a plan can finish after any set, so
/// there Finish waits quietly beside the set to log; a planned one finishes early from the options menu.
export function WorkoutFooter({
  error,
  busy,
  canFinish,
  setsLeft,
  onFinish,
  rest,
  paused,
  nextUp = null,
  exerciseId = null,
  onOpenExercise,
  onRestMutate
}: {
  error: string;
  busy: boolean;
  canFinish: boolean;
  /** Working sets are still open, so finishing now is finishing early. */
  setsLeft: boolean;
  onFinish: () => void;
  rest: RestState;
  paused: boolean;
  /** The next set to log, named in the rest and on the phone's log button. */
  nextUp?: NextUp | null;
  /** The exercise on screen. */
  exerciseId?: string | null;
  onOpenExercise: (exerciseId: string) => void;
  onRestMutate: (action: RestAction, seconds?: number) => void;
}) {
  const compact = useWindowTier() === 'compact';
  const now = useVisibleClock(rest.endsAt > 0 && Date.now() - rest.endsAt < REST_OVER_MS, rest.endsAt);
  const resting = compact && restPhase(rest, now) !== 'idle';
  const early = canFinish && setsLeft;
  const action = compact && !resting && (!canFinish || early) && !paused && !busy && nextUp;
  return (
    <>
      {(error || canFinish || action) && <div className="workout-footer">
        <div className={`workout-footer-actions ${early && action ? 'paired' : ''}`.trim()}>
          {error && <InlineError tone={isPlanChangeNotice(error) ? 'hint' : 'error'} className="workout-footer-error">{error}</InlineError>}
          {canFinish && (
            <Button variant={early ? 'secondary' : 'primary'} className="workout-finish-btn" aria-label="Finish workout" disabled={busy} onClick={onFinish}>
              {early && action ? 'Finish' : 'Finish workout'}
            </Button>
          )}
          {action && (nextUp.exerciseId === exerciseId
            ? <WorkoutLogAction next={nextUp} onOpenExercise={onOpenExercise} />
            : <WorkoutNextExercise next={nextUp} onOpenExercise={onOpenExercise} />)}
        </div>
      </div>}
      {/* A paused workout holds its rest, so the adjustments wait for it to resume. */}
      <WorkoutRestDock rest={rest} now={now} nextUp={nextUp} disabled={busy || paused} onRestMutate={onRestMutate} />
    </>
  );
}
