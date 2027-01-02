import { useCallback, useSyncExternalStore } from 'react';
import type { QueueStatus, SaveQueue } from '../lib/queue';

/// The save queue's status for what shows it. The shell itself hears only what it must act on (app/useApp.ts):
/// every tick goes from saving to saved, and redrawing the whole app for that held up the next one.
export function useQueueStatus(queue: SaveQueue): QueueStatus {
  const subscribe = useCallback((listener: () => void) => queue.subscribe(listener), [queue]);
  return useSyncExternalStore(subscribe, () => queue.current);
}
