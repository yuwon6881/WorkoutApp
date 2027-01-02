import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';
import { ChevronDown, Maximize2 } from 'lucide-react';
import { prefersReducedMotion } from '../lib/motion';
import { haptic } from '../lib/platform';
import { remainingRestSeconds, restTimer, type RestState } from '../lib/restTimer';
import { restPhase, restShareLeft, type RestPhase } from '../lib/restDisplay';
import { showClock } from '../lib/training';
import type { NextUp } from '../lib/workoutLogging';
import type { RestAction } from '../types';
import { Button } from './ui/Button';
import { Modal, useModalDismiss } from './ui/Modal';
import { useRestFold } from './useRestFold';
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

/** How long the bar takes to slide away; the stylesheet's rest-dock-fall runs for the same time. */
const LEAVE_MS = 220;

/// The rest is the bottom of the sheet: a block of accent that drains as the rest runs, with a
/// countdown readable from the bench and its adjustments beside it. It takes the bottom of the scroll
/// area rather than covering it, so starting or ending a rest moves no set row. Wide windows draw it
/// as one slim row. On a phone the adjustments sit under the thumb, and it opens to the whole screen
/// for a phone left on the floor, staying that way for the rest of the workout until folded away.
export function WorkoutRestDock({ rest, now, nextUp = null, disabled, onRestMutate }: RestControls) {
  const [full, setFull] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const phase = restPhase(rest, now);
  const view: RestView | null = phase === 'idle' ? null : {
    phase, nextUp, clock: showClock(remainingRestSeconds(rest, now)), share: phase === 'over' ? 1 : restShareLeft(rest, now)
  };
  const leaving = useLeavingBar(view, full);
  if (!view) return leaving && (
    <div className={`workout-rest-dock ${leaving.phase} leaving`} aria-hidden="true" inert>
      <RestFace view={leaving} />
      <RestAdjustButtons disabled={false} onRestMutate={onRestMutate} />
    </div>
  );
  const controls = <RestAdjustButtons disabled={disabled || phase !== 'running'} onRestMutate={onRestMutate} />;

  return (
    <>
      <div ref={bar} className={`workout-rest-dock ${phase}`} role="group" aria-label="Rest">
        <RestFace view={view} />
        <Button variant="tertiary" className="rest-dock-expand" aria-label="Show the rest full screen" onClick={() => setFull(true)} />
        {controls}
      </div>
      {full && <Modal title="Rest" headless animateExit className="rest-screen" onClose={() => setFull(false)}>
        <RestScreen view={view} bar={bar}>{controls}</RestScreen>
      </Modal>}
    </>
  );
}

/// The bar as it last stood, for the moment it takes to slide away. It lies over the bottom of the sheet
/// by then and takes no taps, so what comes next, the set to log, is already there and working under it.
/// A rest shown full screen leaves as that screen does (ui/modalExit.ts), not as a bar nobody was looking at.
function useLeavingBar(view: RestView | null, full: boolean): RestView | null {
  const [leaving, setLeaving] = useState<RestView | null>(null);
  const last = useRef<RestView | null>(null);
  const resting = view !== null;
  useLayoutEffect(() => { if (view) last.current = view; });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = null;
    if (resting || !before || full || prefersReducedMotion()) return;
    setLeaving(before);
    const timer = window.setTimeout(() => setLeaving(null), LEAVE_MS);
    return () => { window.clearTimeout(timer); setLeaving(null); };
  }, [resting]);
  return leaving;
}

/// −30, +30 and Skip, through the server when the workout is connected, else the device timer.
function RestAdjustButtons({ disabled, onRestMutate }: Pick<RestControls, 'disabled' | 'onRestMutate'>) {
  const adjust = (action: RestAction, seconds?: number) => () => {
    haptic('tick');
    if (onRestMutate) onRestMutate(action, seconds);
    else if (action === 'skip') restTimer.skip();
    else if (action === 'shorten') restTimer.shorten(seconds ?? 0);
    else restTimer.extend(seconds ?? 0);
  };
  return (
    <div className="rest-dock-actions" role="group" aria-label="Adjust rest">
      <Button variant="secondary" disabled={disabled} aria-label="Take 30 seconds off the rest" onClick={adjust('shorten', 30)}>−30</Button>
      <Button variant="secondary" disabled={disabled} aria-label="Add 30 seconds of rest" onClick={adjust('extend', 30)}>+30</Button>
      <Button variant="secondary" disabled={disabled} onClick={adjust('skip')}>Skip</Button>
    </div>
  );
}

function RestScreen({ view, bar, children }: { view: RestView; bar: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const fold = useModalDismiss();
  const screen = useRef<HTMLDivElement>(null);
  useRestFold(bar, screen);
  return (
    <div ref={screen} className={`rest-screen-body ${view.phase}`}>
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
