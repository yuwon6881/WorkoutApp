import { useCallback, useRef } from 'react';
import { replacingShown } from '../lib/serverWait';

/// Reading the app's launch data again. Callers that only want what is current share one read. With
/// `hasShown`, the page is already up on an earlier copy, so a slow answer is said to be on its way.
export function useReload(load: (silent?: boolean) => Promise<void>, hasShown: () => boolean) {
  const running = useRef<Promise<void> | null>(null);

  const reload = useCallback((silent = false) => {
    if (running.current) return running.current;
    const read = hasShown() ? replacingShown(load(silent)) : load(silent);
    const flight = read.finally(() => { if (running.current === flight) running.current = null; });
    running.current = flight;
    return flight;
  }, [load]);

  /// For what a change just saved: a read already under way may have begun before it and would bring
  /// the old gym or weights back, so that one is let finish and another is made.
  const reloadAfterChange = useCallback(async () => {
    if (running.current) await running.current;
    await reload();
  }, [reload]);

  return { reload, reloadAfterChange };
}
