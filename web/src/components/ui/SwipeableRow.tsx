import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useWindowTier } from '../../lib/breakpoints';
import { haptic } from '../../lib/platform';
import { classifyGesture, settleOpen } from '../../lib/rowSwipe';
import { onGestureInterrupted, releaseCapture } from './releaseCapture';
import { shiftOf } from './shiftOf';

type SwipeableRowProps = {
  children: ReactNode;
  actions: ReactNode;
  desktopActions?: ReactNode;
  actionsWidth?: number;
  actionsLabel?: string;
  className?: string;
  /// Renders only the variant for the current window tier instead of both copies hidden by CSS,
  /// for rows whose children hold live state (inputs, timers) that must exist once.
  adaptive?: boolean;
  /// Leaves a rightward drag on a closed row to the page around it, which turns on that swipe.
  passRight?: boolean;
};

function clampOffset(value: number, actionsWidth: number) {
  return Math.max(-actionsWidth, Math.min(0, value));
}

function eventTime(timeStamp: number) {
  return typeof timeStamp === 'number' && Number.isFinite(timeStamp) ? timeStamp : Date.now();
}

/// A small, dependency-free row drawer. The content remains opaque while it moves so the action
/// tray never leaks through, and only horizontal movement takes ownership of a touch gesture.
export function SwipeableRow({
  children,
  actions,
  desktopActions,
  actionsWidth = 92,
  actionsLabel = 'Row actions',
  className = '',
  adaptive = false,
  passRight = false
}: SwipeableRowProps) {
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const surface = useRef<HTMLDivElement>(null);
  const dragOffset = useRef(0);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const pointer = useRef<{
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    velocity: number;
    /** Where the row was drawn when the swipe took it, which is partway when it was still settling. */
    from: number;
    tracking: boolean;
  } | null>(null);
  const suppressClick = useRef(false);

  const tier = useWindowTier();
  const showDesktop = !adaptive || tier !== 'compact';
  const showMobile = !adaptive || tier === 'compact';

  // Settled positions sync imperatively so JSX never carries a stale transform that parent renders
  // or the initial dragging toggle could write back over an active swipe.
  useLayoutEffect(() => {
    if (dragging || draggingRef.current || !surface.current) return;
    surface.current.style.transition = '';
    surface.current.style.transform = `translate3d(${open ? -actionsWidth : 0}px, 0, 0)`;
  }, [open, dragging, actionsWidth, showMobile]);

  const close = useCallback(() => {
    cancelAnimationFrame(frame.current); frame.current = 0;
    pointer.current = null;
    draggingRef.current = false;
    dragOffset.current = 0;
    if (surface.current) {
      surface.current.style.transition = '';
      surface.current.style.transform = 'translate3d(0px, 0, 0)';
    }
    setDragging(false);
    setOpen(false);
  }, []);

  // A swipe the screen turning off cut short never gets its pointerup: the row would stay captured
  // (later taps on the fields inside it click the row instead) and refuse every new swipe.
  const abandonGesture = useCallback(() => {
    const current = pointer.current;
    if (!current) return;
    pointer.current = null;
    cancelAnimationFrame(frame.current); frame.current = 0;
    releaseCapture(surface.current, current.id);
    if (!current.tracking) return;
    draggingRef.current = false;
    setDragging(false);
    if (surface.current) {
      surface.current.style.transition = '';
      surface.current.style.transform = `translate3d(${open ? -actionsWidth : 0}px, 0, 0)`;
    }
    dragOffset.current = open ? -actionsWidth : 0;
  }, [actionsWidth, open]);
  useEffect(() => onGestureInterrupted(abandonGesture), [abandonGesture]);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // A second finger joins a swipe in progress; a first touch can only mean the earlier one is over.
    if (pointer.current?.tracking) {
      if (event.isPrimary === false) return;
      abandonGesture();
    }
    pointer.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastTime: eventTime(event.timeStamp),
      velocity: 0,
      from: 0,
      tracking: false
    };
  }, [abandonGesture]);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const current = pointer.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (!current.tracking) {
      const gesture = classifyGesture(dx, dy);
      if (gesture === 'undecided') return;
      // A closed row has nothing to its left to show, so a page that turns sideways takes that drag.
      if (gesture === 'vertical' || passRight && !open && dx > 0) {
        pointer.current = null;
        return;
      }
      current.tracking = true;
      draggingRef.current = true;
      current.from = clampOffset(shiftOf(surface.current, 'x') ?? (open ? -actionsWidth : 0), actionsWidth);
      if (surface.current) {
        surface.current.style.transition = 'none';
        surface.current.style.transform = `translate3d(${current.from}px, 0, 0)`;
      }
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // Pointer capture can be unavailable for synthetic or interrupted gestures; the row can
        // still finish from the movement itself.
      }
      setDragging(true);
    }
    const now = eventTime(event.timeStamp);
    const dt = Math.max(1, now - current.lastTime);
    current.velocity = (event.clientX - current.lastX) / dt;
    current.lastX = event.clientX;
    current.lastTime = now;
    event.preventDefault();
    dragOffset.current = clampOffset(current.from + dx, actionsWidth);
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (surface.current && draggingRef.current) surface.current.style.transform = `translate3d(${dragOffset.current}px, 0, 0)`;
    });
  }, [actionsWidth, open, passRight]);

  const ignoredSwipes = passRight && !open ? 'left' : '';

  const finishPointer = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const current = pointer.current;
    if (!current || current.id !== event.pointerId) return;
    pointer.current = null;
    cancelAnimationFrame(frame.current); frame.current = 0;
    if (!current.tracking) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      } catch {
        // Already released by the browser; the row still settles below.
      }
    }
    draggingRef.current = false;
    setDragging(false);
    suppressClick.current = true;
    requestAnimationFrame(() => { suppressClick.current = false; });
    const now = eventTime(event.timeStamp);
    const velocity = (now - current.lastTime > 80) ? 0 : current.velocity;
    const shouldOpen = settleOpen({
      wasOpen: open,
      offset: dragOffset.current,
      velocityPxPerMs: velocity,
      actionsWidth
    });
    // The tray clicking into place tells the thumb the Delete is now one tap away.
    if (shouldOpen && !open) haptic('detent');
    const settled = shouldOpen ? -actionsWidth : 0;
    dragOffset.current = settled;
    if (surface.current) {
      surface.current.style.transition = '';
      surface.current.style.transform = `translate3d(${settled}px, 0, 0)`;
    }
    setOpen(shouldOpen);
  }, [actionsWidth, open]);

  const handlePointerCancel = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const current = pointer.current;
    if (!current || current.id !== event.pointerId) return;
    pointer.current = null;
    cancelAnimationFrame(frame.current); frame.current = 0;
    draggingRef.current = false;
    setDragging(false);
    if (!current.tracking) {
      close();
      return;
    }
    const shouldOpen = settleOpen({
      wasOpen: open,
      offset: dragOffset.current,
      velocityPxPerMs: 0,
      actionsWidth
    });
    const settled = shouldOpen ? -actionsWidth : 0;
    dragOffset.current = settled;
    if (surface.current) {
      surface.current.style.transition = '';
      surface.current.style.transform = `translate3d(${settled}px, 0, 0)`;
    }
    setOpen(shouldOpen);
  }, [actionsWidth, close, open]);

  return <>
    {showDesktop && <div className={`swipeable-row-desktop ${className}`.trim()}>
      <div className="swipeable-row-desktop-content">{children}</div>
      <div className="swipeable-row-desktop-actions">{desktopActions ?? actions}</div>
    </div>}
    {showMobile && <div className={`swipeable-row-mobile ${className}`.trim()} data-swipe-ignore={ignoredSwipes} style={{ '--swipe-actions-width': `${actionsWidth}px` } as CSSProperties}>
      <div
        className="swipeable-row-actions"
        role="group"
        aria-label={actionsLabel}
        aria-hidden={!open}
        inert={!(open || dragging)}
        style={{ visibility: (open || dragging) ? undefined : 'hidden' }}
      >
        {actions}
      </div>
      {/* The row owns its sideways drag, so a surrounding page swipe (useHorizontalSwipe) leaves it alone. */}
      <div
        ref={surface}
        className="swipeable-row-surface"
        data-swipe-ignore={ignoredSwipes}
        data-swipe-open={open ? 'true' : 'false'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={handlePointerCancel}
        onClick={() => { if (!suppressClick.current && open) close(); }}
        onKeyDown={event => { if (event.key === 'Escape' && (open || dragging)) { event.preventDefault(); close(); } }}
      >
        {children}
      </div>
    </div>}
  </>;
}
