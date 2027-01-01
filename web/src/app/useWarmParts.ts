import { useEffect } from 'react';
import { isNative } from '../lib/platform';
import { viewReady, type LazyView } from './lazyViews';

/// Likeliest next, first: what Start opens, then the pages and the pop-ups over them, then the logger.
const ORDER: readonly LazyView[] = ['workoutSheet', 'workoutPreview', 'sessionDetail', 'programs', 'exercises', 'muscles',
  'calendarSheet', 'askAi', 'settings', 'workout'];
/** What Start needs on the tap itself is fetched whatever the connection. */
const ALWAYS = 2;

type Connection = { saveData?: boolean; effectiveType?: string };

/// Whether code nobody has asked for yet may be downloaded. The Android app carries its code with it.
export function mayWarmAhead(native: boolean, connection: Connection | undefined): boolean {
  return native || !(connection?.saveData || /2g$/.test(connection?.effectiveType ?? ''));
}

/// Fetches the code of every page and pop-up while the app has nothing else to do, one at a time so a
/// press in between is answered at once. What was pressed before its turn came is fetched by the press.
export function useWarmParts(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    const connection = (navigator as Navigator & { connection?: Connection }).connection;
    const wanted = mayWarmAhead(isNative(), connection) ? ORDER : ORDER.slice(0, ALWAYS);
    const whenIdle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 1500));
    let stopped = false;
    const warm = (index: number) => {
      if (stopped || index >= wanted.length) return;
      whenIdle(() => { if (!stopped) void viewReady(wanted[index]).then(() => warm(index + 1)); });
    };
    warm(0);
    return () => { stopped = true; };
  }, [signedIn]);
}
