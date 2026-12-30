import type { CSSProperties, ReactNode } from 'react';

/// The first frame on a device with no sign-in behind it: the mark alone, centred, until the session
/// check answers with the sign-in screen (or the app). It appears only after a short delay, so a
/// fast answer goes straight to the next screen without a flash. Its styles live in layout.css,
/// which the built page links before any script, as the boot shell (scripts/boot-shell.ts) needs.
/// `loader` takes the mark's place once the wait is long enough to be a server waking up, so there is only
/// ever one dumbbell; the boot shell has none, since it is drawn before the app's own components can be.
/// `age` is how long the boot shell has already shown this same screen, in milliseconds: the app's copy
/// carries on from there instead of fading in a second time.
export function AppSplash({ loader, age = 0 }: { loader?: ReactNode; age?: number }) {
  return (
    <main className="app-splash" role="status" aria-busy="true"
      style={age > 0 ? { '--splash-age': `${Math.round(age)}ms` } as CSSProperties : undefined}>
      <span className="app-splash-mark">
        <img src="/favicon.svg" alt="" />
        {loader}
      </span>
      <span aria-hidden="true">Workout</span>
      <span className="sr-only">Opening Workout</span>
    </main>
  );
}
