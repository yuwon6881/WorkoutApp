/// Asks before something is left: it is handed what to do once leaving is settled.
type Guard = (go: () => void) => void;

let guard: Guard | null = null;

/// Holds the open page's say over every way out of it that is not its own button: the tabs, a link into
/// the app, a jump to Settings. One page at a time has one.
export function guardLeaving(next: Guard): () => void {
  guard = next;
  return () => { if (guard === next) guard = null; };
}

/// Goes at once, or once the page that would be left has agreed.
export function leaveThen(go: () => void): void {
  if (guard) guard(go);
  else go();
}
