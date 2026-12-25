import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { SERVER_BACK } from '../lib/backgroundSyncRetry';
import { onReach } from '../lib/serverReach';
import type { SaveQueue } from '../lib/queue';

/// How long an unreachable server is left before it is asked again: soon at first, since most
/// failures are a phone changing networks, then every 15 seconds while the app is on screen.
const PROBE_MS = [2_000, 5_000, 15_000];

/// The browser only knows whether this device has a network; a server that is down looks connected
/// to it. So a request that found no server counts too, until one gets through.
export function useConnection(queue: SaveQueue) {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [unreachable, setUnreachable] = useState(false);
  const lost = useRef(false);

  useEffect(() => {
    const report = (reached: boolean) => {
      const back = reached && lost.current;
      lost.current = !reached;
      setUnreachable(!reached);
      if (!back) return;
      // The queue only repeated what a read had found; nothing in it is waiting.
      if (!queue.unsaved && queue.current.state === 'offline') queue.clear();
      window.dispatchEvent(new Event(SERVER_BACK));
    };
    const stopListening = onReach(report);
    const unsubscribe = queue.subscribe(status => { if (status.state === 'offline') report(false); });
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      stopListening();
      unsubscribe();
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [queue]);

  return { online, unreachable };
}

/// Asks an unreachable server again by itself: on a timer, and at once when the network or the app
/// comes back. An outage ends without any event in the browser. Returns the same question for
/// someone who does not want to wait.
export function useReconnect({ online, waiting, queue, reload, reopening }: {
  online: boolean;
  /** The last answer was missing, and no launch read is under way. */
  waiting: boolean;
  queue: SaveQueue;
  reload: (silent: boolean) => Promise<void>;
  /** The app still opens from this device, so the launch has to be read whatever else is waiting. */
  reopening: () => boolean;
}): () => Promise<void> {
  const ask = async () => {
    // Edits still in the queue are sent once the server is there. A launch read now could bring back
    // what it had before them, so it is only asked whether it answers.
    if (!queue.unsaved || reopening()) await reload(true);
    else await api.activeWorkoutVersion().catch(() => undefined);
  };
  const latest = useRef(ask);
  latest.current = ask;
  const asking = useRef<Promise<void> | null>(null);
  const reconnect = useCallback(() => asking.current ??= latest.current().finally(() => { asking.current = null; }), []);
  const wasOnline = useRef(online);
  const active = online && waiting;

  useEffect(() => {
    const returned = online && !wasOnline.current;
    wasOnline.current = online;
    if (!active) return;
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    const later = () => { timer = setTimeout(() => void now(), PROBE_MS[Math.min(attempt++, PROBE_MS.length - 1)]); };
    const now = async () => {
      clearTimeout(timer);
      if (document.visibilityState === 'visible') await reconnect();
      if (!stopped) later();
    };
    const seen = () => { if (document.visibilityState === 'visible') void now(); };
    if (returned) void now(); else later();
    document.addEventListener('visibilitychange', seen);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [online, active, reconnect]);

  return reconnect;
}
