import { useCallback, useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { windowTier } from '../../lib/breakpoints';
import { sheetDragged } from '../../lib/coveredPage';
import { haptic } from '../../lib/platform';
import { GestureVelocity } from '../../lib/gestureVelocity';
import { onGestureInterrupted, releaseCapture } from './releaseCapture';
import { shiftOf } from './shiftOf';

const DISMISS_DISTANCE = 140;
const DISMISS_VELOCITY = 0.6; // px per ms, a deliberate flick
const SETTLE_MS = 180;
const INTERACTIVE = 'button,input,select,textarea,a,[role=button],[role=option],[role=slider],[contenteditable=true]';

type Drag = {
  pointerId: number;
  startX: number;
  startY: number;
  /** How far down the sheet already was when this drag took it. */
  from: number;
  lastPreDrag: { y: number; at: number };
  velocity: GestureVelocity;
  moved: boolean;
};

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function eventTime(timeStamp: number) {
  return typeof timeStamp === 'number' && Number.isFinite(timeStamp) ? timeStamp : Date.now();
}

// On compact layouts a dialog is a bottom sheet with a grab handle. Dragging its header (or any
// element marked data-sheet-handle) down past a distance, or flicking it, closes it the same way
// the close button does (a picker's sheet drags by its title); a shorter drag springs back. Controls inside the handle keep their taps.
// A sheet springing back or on its way out is caught where it is; a swipe across it is not a drag.
export function useSheetDrag(ref: RefObject<HTMLElement | null>, onDismiss: () => void) {
  const drag = useRef<Drag | null>(null);
  const frame = useRef(0);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dragOffset = useRef(0);
  /** Until when a sheet let go of is still moving by itself. */
  const movingUntil = useRef(0);
  useEffect(() => () => { cancelAnimationFrame(frame.current); clearTimeout(dismissTimer.current); sheetDragged(false); }, []);

  const reset = useCallback((element: HTMLElement, animate: boolean) => {
    sheetDragged(false);
    const moves = animate && !reducedMotion();
    movingUntil.current = moves ? Date.now() + SETTLE_MS : 0;
    element.style.transition = moves ? `transform ${SETTLE_MS}ms ease-out` : '';
    element.style.transform = '';
  }, []);

  // A drag the screen turning off cut short never gets its pointerup, and would otherwise keep the
  // pointer captured by the sheet (so later taps on its fields click the sheet instead) and the
  // sheet displaced.
  const abandon = useCallback(() => {
    const element = ref.current;
    const current = drag.current;
    drag.current = null;
    cancelAnimationFrame(frame.current); frame.current = 0;
    if (!element || !current) return;
    releaseCapture(element, current.pointerId);
    if (current.moved) reset(element, false);
  }, [ref, reset]);
  useEffect(() => onGestureInterrupted(abandon), [abandon]);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const element = ref.current;
    const target = event.target as HTMLElement | null;
    // A second finger joins a drag in progress; a first touch can only mean the earlier one is over.
    if (drag.current && event.isPrimary !== false) abandon();
    if (!element || !target || windowTier() !== 'compact' || event.button !== 0 || drag.current?.moved) return;
    const rect = element.getBoundingClientRect();
    const onGrabStrip = event.clientY >= rect.top && event.clientY - rect.top < 24;
    const onHandle = Boolean(target.closest('dialog > header, [data-sheet-handle]'));
    if ((!onGrabStrip && !onHandle) || target.closest(INTERACTIVE)) return;
    const at = eventTime(event.timeStamp);
    const velocity = new GestureVelocity();
    velocity.add(event.clientY, at);
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, from: 0, lastPreDrag: { y: event.clientY, at }, velocity, moved: false };
  }, [ref, abandon]);

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const element = ref.current;
    const current = drag.current;
    if (!element || !current || current.pointerId !== event.pointerId) return;
    const at = eventTime(event.timeStamp);
    const down = event.clientY - current.startY;
    if (!current.moved && Math.abs(event.clientX - current.startX) > Math.max(6, Math.abs(down))) { drag.current = null; return; }
    if (!current.moved && down < 6) {
      current.lastPreDrag = { y: event.clientY, at };
      return;
    }
    if (!current.moved) {
      current.moved = true;
      current.from = Date.now() < movingUntil.current ? Math.max(0, shiftOf(element, 'y') ?? 0) : 0;
      movingUntil.current = 0;
      clearTimeout(dismissTimer.current);
      sheetDragged(true);
      element.setPointerCapture?.(event.pointerId);
      // Pre-slop movement within the velocity window belongs to the flick itself when the gesture
      // started after resting a finger on the handle past 60 ms.
      if (at > current.lastPreDrag.at && at - current.lastPreDrag.at <= 60) {
        current.velocity.add(current.lastPreDrag.y, current.lastPreDrag.at);
      }
    }
    current.velocity.add(event.clientY, at);
    dragOffset.current = Math.max(0, current.from + down);
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      element.style.transition = '';
      element.style.transform = `translateY(${dragOffset.current}px)`;
    });
  }, [ref]);

  const finish = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const element = ref.current;
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(frame.current); frame.current = 0;
    if (!element || !current.moved) return;
    const at = eventTime(event.timeStamp);
    const offset = Math.max(0, current.from + event.clientY - current.startY);
    const dismiss = event.type === 'pointerup' && (offset > Math.min(DISMISS_DISTANCE, element.offsetHeight * 0.3) || current.velocity.at(at) > DISMISS_VELOCITY);
    if (!dismiss) { reset(element, true); return; }
    haptic('tick');
    if (reducedMotion()) { onDismiss(); return; }
    movingUntil.current = Date.now() + SETTLE_MS;
    element.style.transition = `transform ${SETTLE_MS}ms ease-out`;
    element.style.transform = 'translateY(100%)';
    dismissTimer.current = setTimeout(onDismiss, SETTLE_MS);
  }, [ref, onDismiss, reset]);

  return { onPointerDown, onPointerMove, onPointerUp: finish, onPointerCancel: finish };
}
