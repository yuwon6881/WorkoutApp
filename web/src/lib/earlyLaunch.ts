/** The launch read as public/boot-shell.js sends it, with when it went and when its answer came. */
type EarlyLaunch = { sentMs: number; answer: Promise<{ response: Response; receivedMs: number }> };
declare global { interface Window { earlyLaunch?: EarlyLaunch } }

const LAUNCH = '/api/bootstrap/launch';
/** Older than this, the page was opened and put aside before the app asked, so it asks for itself. */
const FRESH_MS = 15_000;

/// The launch read sent while the app's own code was still on its way, for the first launch read the app
/// makes. It is handed over once: every later one has to see what has changed since.
export function takeEarlyLaunch(url: string, method: string): EarlyLaunch | null {
  if (typeof window === 'undefined' || url !== LAUNCH || method !== 'GET') return null;
  const early = window.earlyLaunch;
  delete window.earlyLaunch;
  return early && Date.now() - early.sentMs < FRESH_MS ? early : null;
}
