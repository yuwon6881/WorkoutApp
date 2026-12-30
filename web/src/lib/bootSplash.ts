/// How long the launch mark drawn before the scripts (public/boot-shell.js) has been on screen, in
/// milliseconds, or 0 when it is not there: a returning lifter's page, or a wait later in the session.
export function bootSplashAge(root: HTMLElement | null = document.getElementById('root'), now = performance.now()): number {
  const drawnAt = Number(root?.dataset.bootedAt);
  if (!root?.querySelector(':scope > .app-splash') || !Number.isFinite(drawnAt)) return 0;
  return Math.max(0, now - drawnAt);
}
