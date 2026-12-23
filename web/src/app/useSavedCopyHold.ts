import { useEffect, useLayoutEffect, useState } from 'react';
import { recoveryWritePending } from '../lib/workoutRecoveryLock';

const CHECK_MS = 100;

/// Something started on the saved copy that a change of screen would throw away: a field typed in but
/// not left, a keypad or question open over the workout, or a removed set that still offers Undo.
export function hasUnfinishedEntry(typedIn: Element | null, root: ParentNode = document): boolean {
  return (typedIn !== null && typedIn === document.activeElement)
    || root.querySelectorAll('dialog[open]').length > 1
    || root.querySelector('.workout-set-removed') !== null;
}

/**
 * Whether to show the workout saved on this device. The confirmed app replaces that screen, workout
 * included, so the change waits until nothing is half-entered and every edit has reached the device:
 * a workout opened between an edit and its save would show the figure from before it.
 */
export function useSavedCopyHold(needed: boolean, holdable: boolean): boolean {
  const [shown, setShown] = useState(needed);
  if (needed && !shown) setShown(true);
  const [typing] = useState<{ field: Element | null }>(() => ({ field: null }));

  useEffect(() => {
    if (!shown) return;
    const typed = (event: Event) => { typing.field = event.target instanceof Element ? event.target : null; };
    const left = () => { typing.field = null; };
    document.addEventListener('input', typed, true);
    document.addEventListener('focusout', left, true);
    return () => {
      document.removeEventListener('input', typed, true);
      document.removeEventListener('focusout', left, true);
      typing.field = null;
    };
  }, [shown, typing]);

  useLayoutEffect(() => {
    if (needed || !shown) return;
    const settled = () => !holdable || (!hasUnfinishedEntry(typing.field) && !recoveryWritePending());
    if (settled()) { setShown(false); return; }
    const timer = window.setInterval(() => { if (settled()) setShown(false); }, CHECK_MS);
    return () => window.clearInterval(timer);
  }, [needed, shown, holdable, typing]);

  return needed || (shown && holdable);
}
