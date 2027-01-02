import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { GestureVelocity } from '../../lib/gestureVelocity';
import { prefersReducedMotion } from '../../lib/motion';
import { haptic } from '../../lib/platform';
import { shouldDismiss } from '../../lib/swipeDismiss';
import { onGestureInterrupted, releaseCapture } from './releaseCapture';
import { shiftOf } from './shiftOf';
import './SwipeDismiss.css';

const SWIPE_SLOP_PX = 6;
const DISMISS_ANIMATION_MS = 160;

type Press = { id: number; startX: number; startY: number; from: number; width: number; velocity: GestureVelocity; tracking: boolean };

/// Lets a brief message be swiped away to either side. It follows the finger by its own style rather
/// than through React, so a busy moment (the set just logged) never holds it back, and one still
/// springing back can be caught where it is.
export function SwipeDismiss({ children, onDismiss, className = '' }: {
  children: ReactNode;
  onDismiss: () => void;
  className?: string;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const leaving = useRef(0);
  const suppressClick = useRef(false);
  const latest = useRef(onDismiss);
  latest.current = onDismiss;

  function place(offset: number, width: number, transition: string) {
    const element = content.current;
    if (!element) return;
    element.style.transition = transition;
    element.style.transform = offset ? `translate3d(${offset}px, 0, 0)` : '';
    // Fainter the further it goes, and never less than it takes to read it.
    element.style.opacity = offset ? String(Math.max(.4, 1 - Math.min(1, Math.abs(offset) / (width * .6)) * .6)) : '';
  }

  const settle = useCallback(() => place(0, 1, 'transform var(--motion-panel) var(--motion-ease), opacity var(--motion-panel) var(--motion-ease)'), []);

  // A swipe the screen turning off cut short never gets its pointerup.
  const abandon = useCallback(() => {
    const current = press.current;
    press.current = null;
    if (!current) return;
    releaseCapture(wrapper.current, current.id);
    if (current.tracking) settle();
  }, [settle]);
  useEffect(() => {
    const stop = onGestureInterrupted(abandon);
    return () => { stop(); window.clearTimeout(leaving.current); };
  }, [abandon]);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0 || leaving.current) return;
    if (press.current?.tracking && event.isPrimary === false) return;
    const velocity = new GestureVelocity();
    velocity.add(event.clientX, event.timeStamp);
    press.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, from: 0, width: 1, velocity, tracking: false };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const current = press.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.startX;
    if (!current.tracking) {
      const dy = event.clientY - current.startY;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_SLOP_PX) return;
      if (Math.abs(dy) >= Math.abs(dx)) { press.current = null; return; }
      current.tracking = true;
      current.from = shiftOf(content.current, 'x') ?? 0;
      current.width = wrapper.current?.offsetWidth || 200;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture can fail for synthetic or interrupted gestures.
      }
    }
    event.preventDefault();
    current.velocity.add(event.clientX, event.timeStamp);
    place(current.from + dx, current.width, 'none');
  }

  function finish(event: ReactPointerEvent<HTMLDivElement>) {
    const current = press.current;
    if (!current || current.id !== event.pointerId) return;
    press.current = null;
    if (!current.tracking) return;
    releaseCapture(event.currentTarget, event.pointerId);
    suppressClick.current = true;
    window.requestAnimationFrame(() => { suppressClick.current = false; });
    const offset = current.from + event.clientX - current.startX;
    if (event.type !== 'pointerup' || !shouldDismiss(offset, current.velocity.at(event.timeStamp))) { settle(); return; }
    haptic('tick');
    if (prefersReducedMotion()) { latest.current(); return; }
    const element = content.current;
    if (element) {
      element.style.transition = `transform ${DISMISS_ANIMATION_MS}ms ease-out, opacity ${DISMISS_ANIMATION_MS}ms ease-out`;
      element.style.transform = `translate3d(${offset < 0 ? -current.width : current.width}px, 0, 0)`;
      element.style.opacity = '0';
    }
    leaving.current = window.setTimeout(() => latest.current(), DISMISS_ANIMATION_MS);
  }

  return (
    <div
      ref={wrapper}
      className={`swipe-dismiss ${className}`.trim()}
      data-swipe-ignore=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onClickCapture={event => {
        if (!suppressClick.current) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div ref={content} className="swipe-dismiss-content">{children}</div>
    </div>
  );
}
