import { useCallback, useEffect, useRef } from 'react';

const HOLD_MS = 420;
const FIRST_REPEAT_MS = 130;
const FASTEST_REPEAT_MS = 55;

/// A stepper button that keeps stepping while it is held, a little faster the longer it is held. A
/// tap, a click and the keyboard still step once. The action says whether the value moved, so a
/// hold ends by itself at either end.
export function useHoldRepeat(action: () => boolean) {
  const latest = useRef(action);
  latest.current = action;
  const timer = useRef<number | undefined>(undefined);
  const repeated = useRef(false);

  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  useEffect(() => stop, [stop]);

  return {
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      repeated.current = false;
      stop();
      if (event.button !== 0) return;
      const repeat = (wait: number) => {
        repeated.current = true;
        if (latest.current()) timer.current = window.setTimeout(repeat, wait, Math.max(FASTEST_REPEAT_MS, wait - 8));
        else stop();
      };
      timer.current = window.setTimeout(repeat, HOLD_MS, FIRST_REPEAT_MS);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    // A long press on Android would otherwise open a menu over the button being held.
    onContextMenu: (event: React.MouseEvent) => { if (timer.current !== undefined || repeated.current) event.preventDefault(); },
    onClick: () => {
      stop();
      // The click that ends a hold is not another step.
      if (repeated.current) { repeated.current = false; return; }
      latest.current();
    }
  };
}
