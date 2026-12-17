import { useEffect, useState } from 'react';

/// Milliseconds until the count measured from (or down to) `anchorMs` next changes its second.
export function nextTickDelay(nowMs: number, anchorMs: number): number {
  const into = (((nowMs - anchorMs) % 1000) + 1000) % 1000;
  return 1000 - into;
}

/** Display clock only: rest deadlines and alarms continue in RestTimer while hidden. It ticks as the
 *  count from `anchorMs` changes second, so every device showing one deadline changes together. */
export function useVisibleClock(active = true, anchorMs = 0) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      clearTimeout(timer);
      const at = Date.now();
      setNow(at);
      if (active && document.visibilityState === 'visible')
        timer = setTimeout(tick, nextTickDelay(at, Number.isFinite(anchorMs) ? anchorMs : 0));
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', tick); };
  }, [active, anchorMs]);
  return now;
}
