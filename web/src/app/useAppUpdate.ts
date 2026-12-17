import { useEffect, useState } from 'react';
import { applyAppUpdate } from '../lib/appUpdate';
import { isNative } from '../lib/platform';

// A new deployment waits instead of taking over: reloading on its own could interrupt a set being
// typed. The shell offers the update when no workout is open, and the lifter chooses when.
export function useAppUpdate() {
  const [ready, setReady] = useState(false);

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

  return { ready, apply: () => {
    void applyAppUpdate(
      () => navigator.serviceWorker.getRegistration(),
      listener => navigator.serviceWorker.addEventListener('controllerchange', listener, { once: true }),
      () => window.location.reload()
    );
  } };
}
