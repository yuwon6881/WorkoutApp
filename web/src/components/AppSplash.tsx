import type { ReactNode } from 'react';

/// The first frame on a device with no sign-in behind it: the mark alone, centred, until the session
/// check answers with the sign-in screen (or the app). It appears only after a short delay, so a
/// fast answer goes straight to the next screen without a flash. Its styles live in layout.css,
/// which the built page links before any script, as the boot shell (scripts/boot-shell.ts) needs.
/// `children` come in under the mark later still, once the wait is long enough to be a server waking up;
/// the boot shell has none, since it is drawn before the app's own components can be.
export function AppSplash({ children }: { children?: ReactNode }) {
  return (
    <main className="app-splash" role="status" aria-busy="true">
      <img src="/favicon.svg" alt="" />
      <span aria-hidden="true">Workout</span>
      {children}
      <span className="sr-only">Opening Workout</span>
    </main>
  );
}
