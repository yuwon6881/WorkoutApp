import { useEffect, useRef } from 'react';
import { watchSyncRetry } from '../lib/backgroundSyncRetry';
import type { SaveQueue } from '../lib/queue';

/// Keeps retrying background workout work (a pending finish or offline start) after a request
/// fails, while it is enabled. `retry` may change every render; the latest one is used.
export function useBackgroundSyncRetry({ queue, enabled, retry }: { queue: SaveQueue; enabled: boolean; retry: () => void }) {
  const latestRetry = useRef(retry);
  latestRetry.current = retry;
  useEffect(() => {
    if (!enabled) return;
    return watchSyncRetry(queue, () => latestRetry.current());
  }, [queue, enabled]);
}
