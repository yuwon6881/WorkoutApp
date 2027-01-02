/// Runs something once the app has nothing else to do; Safari has no such signal, so there it waits a moment.
export function whenIdle(run: () => void): () => void {
  if (!window.requestIdleCallback) { const timer = window.setTimeout(run, 1500); return () => window.clearTimeout(timer); }
  const asked = window.requestIdleCallback(run);
  return () => window.cancelIdleCallback(asked);
}
