import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../lib/motion';

/// Long enough for a tick to fill and its sweep to cross the row, short enough not to be a wait.
export const TICK_HOLD_MS = 280;

/// The full-screen rest opens by itself when a set is logged, so only other dialogs are the lifter's own.
const openDialogs = () => document.querySelectorAll('dialog[open]:not(.rest-screen)').length;

/// The page that turns by itself after a set is logged waits until the tick has been seen: the save,
/// the rest and the record are not held, only the turn. Anything else the lifter does first cancels it
/// (`stay`), and so does a dialog they opened from the page. With reduced motion, or nobody looking,
/// there is no tick to wait for. `leadingTo` is where the page is about to go, for what the footer names.
export function useHeldTurn(pageIndex: number, turn: (index: number) => void) {
  const [leadingTo, setLeadingTo] = useState<number | null>(null);
  const held = useRef<{ index: number; timer: number } | null>(null);
  const latest = useRef(turn);
  latest.current = turn;

  function stay() {
    if (!held.current) return;
    window.clearTimeout(held.current.timer);
    held.current = null;
    setLeadingTo(null);
  }

  function turnAfterTick(index: number) {
    stay();
    if (index === pageIndex || prefersReducedMotion() || document.visibilityState !== 'visible') {
      latest.current(index);
      return;
    }
    const before = openDialogs();
    const timer = window.setTimeout(() => {
      held.current = null;
      setLeadingTo(null);
      if (openDialogs() <= before) latest.current(index);
    }, TICK_HOLD_MS);
    held.current = { index, timer };
    setLeadingTo(index);
  }

  // The page moved some other way first, such as an exercise chosen on the watch.
  useEffect(() => { stay(); }, [pageIndex]);
  // A workout put away in that moment still opens on the next exercise.
  useEffect(() => () => {
    const waiting = held.current;
    stay();
    if (waiting) latest.current(waiting.index);
  }, []);

  return { leadingTo, turnAfterTick, stay };
}
