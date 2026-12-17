/// A takeover is announced within moments; without an announcement Reload must still do something.
export const TAKEOVER_WAIT_MS = 5_000;

export async function applyAppUpdate(
  getRegistration: () => Promise<ServiceWorkerRegistration | undefined>,
  onTakeover: (listener: () => void) => void,
  reloadPage: () => void
): Promise<void> {
  let reloaded = false;
  const reload = () => {
    if (reloaded) return;
    reloaded = true;
    reloadPage();
  };
  // Another tab can activate the update before this tab's Reload button is clicked.
  // With no waiting worker, skip-waiting cannot trigger a controlling event.
  try {
    const registration = await getRegistration();
    if (registration?.waiting) {
      // Workbox classifies updates installed by a sibling tab as external; those do not always
      // trigger its automatic reload. A requested takeover must reload this tab regardless of
      // which tab installed the worker, so listen first, then message the waiting worker itself.
      onTakeover(reload);
      registration.waiting.postMessage({type: 'SKIP_WAITING'});
      // The browser can hold the takeover back while the old worker is busy, or never announce it.
      setTimeout(reload, TAKEOVER_WAIT_MS);
    }
    else reload();
  } catch {
    reload();
  }
}
