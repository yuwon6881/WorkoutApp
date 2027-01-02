import { useRef, type PointerEvent } from 'react';
import { clearsToast } from '../../lib/toastPush';

const LEAVE_MS = 140;
const SETTLE_MS = 180;
const HELD_MS = 60;
/** How far past the finger it goes as it fades. */
const LEAVE_PX = 24;

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/// Lets a brief message follow the finger up and away, or be tapped away, before its time is over.
export function useToastPush(onClear: () => void) {
  const press = useRef<{ id: number; x: number; y: number; at: number } | null>(null);
  const latest = useRef(onClear);
  latest.current = onClear;

  function release(event: PointerEvent<HTMLDivElement>, clears: boolean) {
    const toast = event.currentTarget;
    const from = toast.style.translate || '0 0';
    const up = Math.min(0, event.clientY - (press.current?.y ?? event.clientY));
    press.current = null;
    toast.style.translate = '';
    const clear = latest.current;
    if (reduced()) { if (clears) clear(); return; }
    if (!clears) { toast.animate([{ translate: from }, { translate: '0 0' }], { duration: SETTLE_MS, easing: 'ease-out' }); return; }
    const leaving = toast.animate([{ translate: from }, { translate: `0 ${up - LEAVE_PX}px`, opacity: 0 }], { duration: LEAVE_MS, easing: 'ease-in', fill: 'forwards' });
    // Held at its end until it has been taken away, or a newer message has come in its place.
    leaving.onfinish = () => { clear(); window.setTimeout(() => leaving.cancel(), HELD_MS); };
  }

  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      if (press.current?.id !== event.pointerId) return;
      event.currentTarget.style.translate = `0 ${Math.min(0, event.clientY - press.current.y)}px`;
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const from = press.current;
      if (from?.id !== event.pointerId) return;
      release(event, clearsToast(event.clientX - from.x, event.clientY - from.y, event.timeStamp - from.at));
    },
    onPointerCancel(event: PointerEvent<HTMLDivElement>) {
      if (press.current?.id === event.pointerId) release(event, false);
    }
  };
}
