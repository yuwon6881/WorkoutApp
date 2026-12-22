import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ChevronDown, Maximize2 } from 'lucide-react';
import { remainingRestSeconds, type RestState } from '../lib/restTimer';
import { restPhase, restShareLeft, type RestPhase } from '../lib/restDisplay';
import { showClock } from '../lib/training';
import type { NextUp } from '../lib/workoutLogging';
import type { RestAction } from '../types';
import { Button } from './ui/Button';
import { Modal, useModalDismiss } from './ui/Modal';
import { RestAdjustButtons } from './WorkoutRestBar';
import './WorkoutRest.css';

type RestControls = {
  rest: RestState;
  /** The footer's clock, which also decides when the rest leaves the screen. */
  now: number;
  nextUp?: NextUp | null;
  disabled: boolean;
  onRestMutate?: (action: RestAction, seconds?: number) => void;
};
type RestView = { phase: Exclude<RestPhase, 'idle'>; clock: string; share: number; nextUp: NextUp | null };

/// On a phone the rest is the bottom of the sheet: a block of accent that drains as the rest runs,
/// with a countdown readable from the bench and its adjustments under the thumb. It takes the
/// bottom of the scroll area rather than covering it, so starting or ending a rest moves no set row.
/// It opens to the whole screen for a phone left on the floor, and stays that way for the rest of
/// the workout until it is folded away. Wider layouts keep the rest in the header (WorkoutRestBar).
export function WorkoutRestDock({ rest, now, nextUp = null, disabled, onRestMutate }: RestControls) {
  const [full, setFull] = useState(false);
  const phase = restPhase(rest, now);
  if (phase === 'idle') return null;
  const view: RestView = {
    phase, nextUp, clock: showClock(remainingRestSeconds(rest, now)), share: phase === 'over' ? 1 : restShareLeft(rest, now)
  };
  const controls = <RestAdjustButtons className="rest-dock-actions" variant="secondary" disabled={disabled || phase !== 'running'} onRestMutate={onRestMutate} />;

  return (
    <>
      <div className={`workout-rest-dock ${phase}`} role="group" aria-label="Rest">
        <RestFace view={view} />
        <Button variant="tertiary" className="rest-dock-expand" aria-label="Show the rest full screen" onClick={() => setFull(true)} />
        {controls}
      </div>
      {full && <Modal title="Rest" headless animateExit className="rest-screen" onClose={() => setFull(false)}>
        <RestScreen view={view}>{controls}</RestScreen>
      </Modal>}
    </>
  );
}

function RestScreen({ view, children }: { view: RestView; children: ReactNode }) {
  const fold = useModalDismiss();
  return (
    <div className={`rest-screen-body ${view.phase}`}>
      <RestFace view={view} />
      <Button variant="tertiary" className="rest-screen-fold" aria-label="Back to the workout" onClick={() => fold?.()}>
        <ChevronDown size={24} />
      </Button>
      {children}
    </div>
  );
}

/// The countdown drawn twice, once on the plain surface and once on the accent, with the accent copy
/// cut at the level the rest has drained to, so every digit stays readable as the edge crosses it.
function RestFace({ view }: { view: RestView }) {
  const face = (
    <>
      {/* The dock's full-screen button, drawn with the face so it changes colour at the edge too. */}
      <Maximize2 className="rest-dock-mark" size={18} aria-hidden="true" />
      <span className="rest-dock-value" style={{ '--rest-chars': Math.max(4, view.clock.length) } as CSSProperties}>{view.phase === 'over' ? 'Go' : view.clock}</span>
      <span className="rest-dock-next">
        <span className="rest-dock-label">{view.phase === 'over' ? 'Rest over' : view.phase === 'paused' ? 'Rest paused' : view.nextUp ? 'Next' : 'Resting'}</span>
        {view.nextUp && <span className={`rest-dock-name ${view.nextUp.here ? 'here' : ''}`.trim()}>{view.nextUp.name}</span>}
        {view.nextUp && <span className="rest-dock-detail">{view.nextUp.detail}</span>}
      </span>
    </>
  );
  return (
    <>
      <div className="rest-face" role="timer" aria-live="off">{face}</div>
      <div className="rest-face lit" aria-hidden="true" style={{ '--rest-gone': `${(100 * (1 - view.share)).toFixed(2)}%` } as CSSProperties}>{face}</div>
    </>
  );
}
