import { useEffect, useState } from 'react';
import { applyAppUpdate, TAKEOVER_WAIT_MS } from '../lib/appUpdate';
import { isNative } from '../lib/platform';
import { useUpdateHeld } from '../lib/updateHold';

export type AppUpdate = {
  /** Update was pressed and the browser is changing versions. */
  applying: boolean;
  apply: () => void;
};

// A new deployment waits instead of taking over: reloading on its own could interrupt a set being
// typed. The shell offers the update when no workout is open and the page holds nothing a reload
// would lose, and the lifter chooses when.
export function useAppUpdate(): AppUpdate & { offered: boolean } {
  const [ready, setReady] = useState(false);
  const [applying, setApplying] = useState(false);
  const held = useUpdateHeld();

  useEffect(() => {
    if (isNative() || !('serviceWorker' in navigator)) return;
    let cancelled = false;
    void import('virtual:pwa-register').then(({ registerSW }) => {
      if (cancelled) return;
      registerSW({
        immediate: true,
        onNeedRefresh: () => setReady(true)
      });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // The page has reloaded long before this, unless the browser asked about a save still on its way
  // and the lifter stayed. The update is then offered again.
  useEffect(() => {
    if (!applying) return;
    const timer = setTimeout(() => setApplying(false), TAKEOVER_WAIT_MS * 2);
    return () => clearTimeout(timer);
  }, [applying]);

  return { offered: ready && !held, applying, apply: () => {
    setApplying(true);
    void applyAppUpdate(
      () => navigator.serviceWorker.getRegistration(),
      listener => navigator.serviceWorker.addEventListener('controllerchange', listener, { once: true }),
      () => window.location.reload()
    );
  } };
}
