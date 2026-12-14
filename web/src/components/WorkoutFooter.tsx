import type { RestState } from '../lib/restTimer';
import type { RestAction } from '../types';
import { Button } from './ui/Button';
import { WorkoutRestDock } from './WorkoutRestDock';
import {InlineError} from './ui/InlineError';

/// The bottom of the sheet. Sets are logged with their own tick, so the footer only appears when it
/// has something to say: an error or, once every working set is logged, the way to finish. Above it,
/// a phone shows the running rest's adjustments in the thumb zone (WorkoutRestDock.tsx). Finishing
/// early lives in the workout's options menu; a personal best floats under the header.
export function WorkoutFooter({
  error,
  busy,
  canFinish,
  onFinish,
  rest,
  paused,
  nextUp = null,
  onRestMutate
}: {
  error: string;
  busy: boolean;
  canFinish: boolean;
  onFinish: () => void;
  rest: RestState;
  paused: boolean;
  /** The set the rest leads into, named in the phone's rest dock. */
  nextUp?: string | null;
  onRestMutate: (action: RestAction, seconds?: number) => void;
}) {
  // A paused workout holds its rest, so the adjustments wait for it to resume, as in the header.
  const dock = <WorkoutRestDock rest={rest} nextUp={nextUp} disabled={busy || paused} onRestMutate={onRestMutate} />;
  if (!error && !canFinish) return dock;
  return (
    <>
      {dock}
      <div className="workout-footer">
        <div className="workout-footer-actions">
          {error && <InlineError className="workout-footer-error">{error}</InlineError>}
          {canFinish && (
            <Button variant="primary" className="workout-finish-btn" aria-label="Finish workout" disabled={busy} onClick={onFinish}>
              Finish workout
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
