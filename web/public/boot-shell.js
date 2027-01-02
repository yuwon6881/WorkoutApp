// Draws the app's first frame from the <template> that the build put into index.html, so a cold
// start paints the loading shell before the scripts have parsed. A cancelled sign-in returns to the
// sign-in screen instead, so the training shell is left out there, and a device with no sign-in
// behind it (src/lib/signedInDevice.ts) draws the neutral mark rather than an Overview shape that
// would turn into the sign-in card. Kept as a same-origin file because the Content-Security-Policy
// (script-src 'self') blocks inline scripts.
//
// On a device with a sign-in behind it, this is also the first moment anything can be asked for: the
// launch read (src/lib/earlyLaunch.ts picks up its answer) and the code of the page being opened
// (scripts/page-parts.ts) go out here, rather than once the app's own code has arrived and run.
(() => {
  try {
    if (location.pathname === '/' && new URLSearchParams(location.search).get('central_error')) return;
    let returning = true;
    try { returning = Boolean(localStorage.getItem('workout-signed-in') || localStorage.getItem('workout-launch-snapshot')); } catch { /* Assume a returning lifter. */ }
    const template = document.getElementById(returning ? 'boot-shell' : 'boot-splash') || document.getElementById('boot-shell');
    const root = document.getElementById('root');
    if (template && root && !root.firstChild) {
      root.appendChild(template.content.cloneNode(true));
      // The app's own launch mark carries on from here (src/lib/bootSplash.ts).
      root.dataset.bootedAt = String(performance.now());
    }
    if (!returning) return;

    const path = location.pathname.replace(/(.)\/+$/, '$1');
    const pages = document.getElementById('boot-parts');
    const page = pages && (pages.content.querySelector(`[data-page="/${path.split('/')[1]}"]`) || pages.content.querySelector('[data-page="/"]'));
    // Set aside under this key while a workout is open (src/lib/launchSnapshot.ts).
    let workoutOpen = false;
    try { workoutOpen = localStorage.getItem('workout-launch-snapshot-open') !== null; } catch { /* The app fetches it itself. */ }
    const workout = workoutOpen && pages && pages.content.querySelector('[data-page="workout"]');
    for (const parts of [workout, page]) if (parts) document.head.append(...parts.cloneNode(true).childNodes);

    if (navigator.onLine !== false) {
      const sentMs = Date.now();
      const answer = fetch('/api/bootstrap/launch', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Workout-Request': '1' } })
        .then(response => ({ response, receivedMs: Date.now() }));
      // The app reports a failed launch itself; until it has asked, nobody is listening.
      answer.catch(() => undefined);
      window.earlyLaunch = { sentMs, answer };
    }
  } catch {
    // Without the shell the page waits for React's first render, as it always could.
  }
})();
